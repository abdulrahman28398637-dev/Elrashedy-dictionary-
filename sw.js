/* Elrashedy dictionary — offline shell.
   The app opens with no network, and a new build never swaps itself in:
   the cached page is what is served, and it only changes when the page hands the
   freshly downloaded copy over (his tap on تحديث) and then reloads once. */
var CACHE = "elrashedy-shell-v1";
var INDEX = new URL("./index.html", self.location.href).href;

self.addEventListener("install", function (e) {
  /* no skipWaiting: a new worker waits until every tab is closed */
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll([INDEX, "./manifest.json"]).catch(function () {});
    }).catch(function () {})
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); }).catch(function () {})
  );
});

/* the page sends the newest copy here after his tap, then reloads once */
self.addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.type !== "PUT" || typeof d.body !== "string" || !d.body) return;
  var url = INDEX;
  try { if (d.url) url = new URL(d.url, self.location.href).href; } catch (err) { url = INDEX; }
  var body = new Response(d.body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all([c.put(url, body.clone()), c.put(INDEX, body.clone())]);
    }).then(function () {
      if (e.ports && e.ports[0]) e.ports[0].postMessage({ ok: true });
    }).catch(function () {
      if (e.ports && e.ports[0]) e.ports[0].postMessage({ ok: false });
    })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  /* the version check and the download always go to the network, never to the cache */
  if (url.search.indexOf("nocache=") > -1 || url.search.indexOf("raw=") > -1) return;

  var isShell = req.mode === "navigate" || /\/$/.test(url.pathname) || /\/index\.html$/.test(url.pathname);
  if (isShell) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || caches.match(INDEX, { ignoreSearch: true });
      }).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
          return res;
        }).catch(function () { return caches.match(INDEX, { ignoreSearch: true }); });
      })
    );
    return;
  }

  /* everything else: try the network, keep a copy, fall back to the cache offline */
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () { return caches.match(req, { ignoreSearch: true }); })
  );
});
