// Supabase Edge Function: notify-new-order
//
// 1) Database Webhook (INSERT on public.delivery_orders)  ->  Web Push to the saved staff devices
// 2) "Send test push" button in the Staff app            ->  Web Push to the caller's own devices
//
// No npm packages: Web Push encryption (RFC 8291, aes128gcm) and VAPID signing (RFC 8292) use WebCrypto.
//
// Secrets (Edge Functions > Secrets). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY already exist.
//   VAPID_PUBLIC_KEY   VAPID_PRIVATE_KEY   VAPID_SUBJECT (e.g. mailto:you@example.com)
//   WEBHOOK_SECRET     the same random value you put in the webhook header "x-webhook-secret"
//   PUSH_ROLES         optional, default "admin". Example: "admin,rider,staff"
//   PUSH_TTL           optional seconds a push may wait for an offline phone, default 21600 (6 h)

declare const Deno: any;

const enc = new TextEncoder();
const env = (k: string): string => {
  try { if (typeof Deno !== "undefined") return Deno.env.get(k) ?? ""; } catch (_e) { /* not Deno */ }
  return (globalThis as any).process?.env?.[k] ?? "";
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// ---------- small helpers ----------
const b64u = {
  enc: (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  dec: (s: string): Uint8Array => {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  },
};
const concat = (...a: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) { out.set(x, o); o += x.length; }
  return out;
};
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))));
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// ---------- Web Push: payload encryption (RFC 8291, aes128gcm) ----------
export async function encryptPayload(
  plain: Uint8Array, p256dh: string, authSecretB64: string,
  fixed?: { privJwk: JsonWebKey; salt: Uint8Array },   // fixed values are only for tests
): Promise<Uint8Array> {
  if (plain.length > 3000) throw new Error("payload too large");
  const uaPub = b64u.dec(p256dh), authSecret = b64u.dec(authSecretB64);
  if (uaPub.length !== 65 || uaPub[0] !== 4) throw new Error("bad p256dh");
  const ec = { name: "ECDH", namedCurve: "P-256" };

  let asPriv: CryptoKey, asPub: Uint8Array;
  if (fixed) {
    asPriv = await crypto.subtle.importKey("jwk", fixed.privJwk, ec, false, ["deriveBits"]);
    asPub = concat(new Uint8Array([4]), b64u.dec(fixed.privJwk.x!), b64u.dec(fixed.privJwk.y!));
  } else {
    const kp = await crypto.subtle.generateKey(ec, true, ["deriveBits"]);
    asPriv = kp.privateKey;
    asPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPub, ec, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPriv, 256));

  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plain, new Uint8Array([2]))));
  const header = concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub); // record size 4096
  return concat(header, cipher);
}

// ---------- VAPID (RFC 8292) ----------
let vapidKeyCache: { pub: string; key: CryptoKey } | null = null;
async function vapidSigningKey(pub: string, priv: string): Promise<CryptoKey> {
  if (vapidKeyCache && vapidKeyCache.pub === pub) return vapidKeyCache.key;
  const p = b64u.dec(pub);
  if (p.length !== 65 || p[0] !== 4) throw new Error("VAPID_PUBLIC_KEY is not a valid P-256 public key");
  const key = await crypto.subtle.importKey(
    "jwk", { kty: "EC", crv: "P-256", x: b64u.enc(p.slice(1, 33)), y: b64u.enc(p.slice(33)), d: priv, ext: true },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  vapidKeyCache = { pub, key };
  return key;
}
export async function vapidAuthHeader(endpoint: string, subject: string, pub: string, priv: string): Promise<string> {
  const key = await vapidSigningKey(pub, priv);
  const head = b64u.enc(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u.enc(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject,
  })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head + "." + body)));
  return `vapid t=${head}.${body}.${b64u.enc(sig)}, k=${pub}`;
}

// ---------- sending ----------
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;
type Sub = { id: string; user_id?: string; endpoint: string; p256dh: string; auth: string };

export async function sendPush(sub: Sub, payload: unknown): Promise<number> {
  if (!PUSH_HOST.test(sub.endpoint)) return 410;       // never POST to anything that is not a push service
  const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": String(Math.max(60, Number(env("PUSH_TTL")) || 21600)),
      "Urgency": "high",                                 // wake a sleeping phone immediately
      "Authorization": await vapidAuthHeader(sub.endpoint, env("VAPID_SUBJECT") || "mailto:admin@example.com", env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY")),
    },
    body,
  });
  try { await res.arrayBuffer(); } catch (_e) { /* ignore */ }
  return res.status;
}

// ---------- order -> notification text ----------
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const money = (n: unknown) => (n == null || n === "" ? "" : "KSh " + String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
export function orderPayload(r: Record<string, unknown>) {
  const lines = String(r.item_description ?? "").split(" | ").map((s) => s.trim())
    .filter((s) => s && !/^(Receiver:|Contact on arrival:|Service fee|Details:)/i.test(s));
  const parts = r.errand_type ? ["Errand: " + clip(r.errand_type, 40)] : [];
  parts.push(...lines.slice(0, 2));
  return {
    id: String(r.id), ref: clip(r.booking_ref, 40) || "New order",
    pickup: clip(r.pickup_location, 80), dropoff: clip(r.dropoff_location, 80),
    item: clip(parts.join(", "), 100), fare: money(r.fare_kes), url: "./",
  };
}

// ---------- database access (service role, bypasses RLS) ----------
const rest = (path: string, init: RequestInit = {}) => {
  const k = env("SUPABASE_SERVICE_ROLE_KEY");
  return fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, {
    ...init, headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
};
async function subsFor(filter: string): Promise<Sub[]> {
  const r = await rest(`staff_push_subscriptions?select=id,user_id,endpoint,p256dh,auth&${filter}`);
  if (!r.ok) throw new Error("subscriptions query failed: " + r.status);
  return await r.json();
}
async function roleSubs(): Promise<Sub[]> {
  const roles = (env("PUSH_ROLES") || "admin").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z]+$/.test(s));
  const r = await rest(`staff?select=user_id&active=eq.true&role=in.(${roles.join(",")})`);
  if (!r.ok) throw new Error("staff query failed: " + r.status);
  const ids: string[] = (await r.json()).map((x: { user_id: string }) => x.user_id);
  return ids.length ? await subsFor(`user_id=in.(${ids.join(",")})`) : [];
}

async function deliver(subs: Sub[], payload: unknown) {
  const results = await Promise.allSettled(subs.map((s) => sendPush(s, payload)));
  let sent = 0; const gone: string[] = []; const codes: number[] = [];
  results.forEach((r, i) => {
    if (r.status === "rejected") { console.error("push failed", subs[i].id, String(r.reason)); codes.push(0); return; }
    codes.push(r.value);
    if (r.value >= 200 && r.value < 300) sent++;
    else if (r.value === 404 || r.value === 410) gone.push(subs[i].id);   // expired: remove it
    else console.error("push service answered", r.value, "for", subs[i].id);
  });
  if (gone.length) await rest(`staff_push_subscriptions?id=in.(${gone.join(",")})`, { method: "DELETE" }).catch((e) => console.error(e));
  return { devices: subs.length, sent, removed: gone.length, codes };
}

// ---------- request handler ----------
export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = env("WEBHOOK_SECRET");
  if (!secret || !env("VAPID_PUBLIC_KEY") || !env("VAPID_PRIVATE_KEY")) return json({ error: "not_configured" }, 500);

  let body: any;
  try { body = await req.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }

  try {
    // A) Database Webhook
    const given = req.headers.get("x-webhook-secret");
    if (given) {
      if (!(await safeEqual(given, secret))) return json({ error: "unauthorized" }, 401);
      if (body?.type !== "INSERT" || body?.table !== "delivery_orders" || !body?.record?.id) return json({ ok: true, skipped: true });
      const out = await deliver(await roleSubs(), orderPayload(body.record));
      console.log("new order", body.record.booking_ref, JSON.stringify(out));
      return json({ ok: true, ...out });
    }

    // B) Test push from the app (signed-in staff member, sent only to their own devices)
    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!bearer || !body?.test) return json({ error: "unauthorized" }, 401);
    const u = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${bearer}` } });
    if (!u.ok) return json({ error: "unauthorized" }, 401);
    const uid = String((await u.json()).id || "");
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: "unauthorized" }, 401);
    const st = await (await rest(`staff?select=user_id&user_id=eq.${uid}&active=eq.true`)).json();
    if (!Array.isArray(st) || !st.length) return json({ error: "not_staff" }, 403);

    const subs = await subsFor(`user_id=eq.${uid}`);
    if (!subs.length) return json({ ok: true, devices: 0, sent: 0, removed: 0, codes: [] });
    const payload = {
      test: true, id: "test-" + Date.now(), ref: "Test alert",
      pickup: "Westlands", dropoff: "Kilimani", item: "Background push is working", fare: "", url: "./",
    };
    // delay (max 20 s) gives you time to lock the phone. It runs in the background, so locking the
    // phone (which drops the app's connection) cannot cancel it.
    const wait = Math.min(20, Math.max(0, Number(body.delay) || 0));
    const sleep = () => new Promise((r) => setTimeout(r, wait * 1000));
    const rt = (globalThis as any).EdgeRuntime;
    if (wait && rt?.waitUntil) {
      rt.waitUntil(sleep().then(() => deliver(subs, payload)).catch((e) => console.error(e)));
      return json({ ok: true, devices: subs.length, scheduled: wait });
    }
    if (wait) await sleep();
    return json({ ok: true, ...(await deliver(subs, payload)) });
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
}

if (typeof Deno !== "undefined" && Deno.serve) Deno.serve(handle);
