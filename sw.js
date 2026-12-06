/* TWISEND Staff service worker. Controls only the folder this file is in.
   Bump VERSION whenever you upload changed files. */
var PREFIX = "twisend-staff-app-";
var VERSION = "v2";
var CACHE = PREFIX + VERSION;
var FILES = ["./index.html", "./manifest.json", "./logo.png", "./icon-192.png", "./icon-512.png",
  "./icon-maskable-512.png", "./apple-touch-icon.png", "./badge-96.png"];
var ROOT = new URL("./", self.location).href;
var URLS = FILES.map(function (f) { return new URL(f, ROOT).href; });
var INDEX = new URL("./index.html", ROOT).href;

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(URLS.map(function (u) { return new Request(u, { cache: "reload" }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    /* Delete ONLY this app's old caches. Other sites on the same domain are left alone. */
    return Promise.all(keys.filter(function (k) { return k.indexOf(PREFIX) === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* Network first (so updates arrive), cache as the offline fallback.
   Supabase and every other site are never intercepted or cached. */
self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var clean = req.url.split("#")[0].split("?")[0];
  var page = req.mode === "navigate" && (clean === ROOT || clean === INDEX);
  var key = page ? INDEX : clean;
  if (URLS.indexOf(key) < 0) return;
  e.respondWith(fetch(req).then(function (res) {
    if (res.ok) {
      var copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(key, copy); }));
    }
    return res;
  }).catch(function () {
    return caches.open(CACHE).then(function (c) { return c.match(key); })
      .then(function (hit) { return hit || Response.error(); });
  }));
});

/* ---------- Background Web Push: runs even when the app is closed and the phone is locked ---------- */
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; }
  catch (err) { try { d = { body: e.data.text() }; } catch (err2) { d = {}; } }

  var title = d.test ? "✅ TWISEND test alert" : "🛎 New order" + (d.ref ? " " + d.ref : "");
  var lines = [];
  if (d.pickup || d.dropoff) lines.push((d.pickup || "?") + " → " + (d.dropoff || "?"));
  var extra = [d.item, d.fare].filter(Boolean).join(" · ");
  if (extra) lines.push(extra);
  var id = String(d.id || "");

  e.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body: lines.join("\n") || d.body || "Open Twisend Staff to see the order.",
      icon: "./icon-192.png",
      badge: "./badge-96.png",
      vibrate: [500, 200, 500, 200, 900],
      tag: "twisend-order-" + (id || Date.now()),   /* one notification per order, so none replace each other */
      renotify: true,
      requireInteraction: true,                      /* stays until you tap or swipe it away */
      timestamp: Date.now(),
      data: { url: "./", id: id, ref: d.ref || "" }
    }),
    /* if the app happens to be open, make it refresh its list right now */
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      list.forEach(function (c) { c.postMessage({ type: "order-push", id: id }); });
    })
  ]));
});

/* Tapping a notification brings the app to the front (or opens it) and shows that order */
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var data = e.notification.data || {};
  var id = String(data.id || "");
  var real = id && id.indexOf("test-") !== 0;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var u = list[i].url.split("#")[0].split("?")[0];
      if ((u === ROOT || u === INDEX) && "focus" in list[i]) {
        return list[i].focus().then(function (c) {
          if (c && c.postMessage) c.postMessage({ type: "order-push", open: real, id: id });
        });
      }
    }
    return self.clients.openWindow(ROOT + (real ? "?order=" + encodeURIComponent(id) : ""));
  }));
});

/* The browser replaced this device's push subscription: the app saves the new one next time it runs */
self.addEventListener("pushsubscriptionchange", function (e) {
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    list.forEach(function (c) { c.postMessage({ type: "resubscribe" }); });
  }));
});
