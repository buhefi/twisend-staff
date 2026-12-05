/* TWISEND Staff service worker. Controls only the folder this file is in.
   Bump VERSION whenever you upload changed files. */
var PREFIX = "twisend-staff-app-";
var VERSION = "v1";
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

/* Tapping a new-order notification brings the app to the front */
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var u = list[i].url.split("#")[0].split("?")[0];
      if ((u === ROOT || u === INDEX) && "focus" in list[i]) return list[i].focus();
    }
    return self.clients.openWindow(ROOT);
  }));
});
