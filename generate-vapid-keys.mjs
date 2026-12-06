// Generates a VAPID key pair. Needs only Node.js 18 or newer (nothing to install).
//   node generate-vapid-keys.mjs
// Keep the PRIVATE key secret. Never put it in index.html or in GitHub.
import { webcrypto as crypto } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)); // 65 bytes
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

console.log("\nVAPID_PUBLIC_KEY  (goes in index.html and in Supabase secrets):\n" + b64url(pub));
console.log("\nVAPID_PRIVATE_KEY (Supabase secrets ONLY, keep secret):\n" + jwk.d);
console.log("\nWEBHOOK_SECRET    (random, goes in Supabase secrets and the webhook header):\n" + b64url(crypto.getRandomValues(new Uint8Array(24))) + "\n");
