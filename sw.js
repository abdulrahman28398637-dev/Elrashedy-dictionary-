/* Elrashedy dictionary - offline shell.
   Keeps the page and the icons available offline. The page itself and the
   manifest are always revalidated against the network first, so a new
   index.html you upload shows up on the next online open instead of being
   stuck in the cache. */
var CACHE = "vocab-shell-v1";
var CORE = ["./", "./index.html", "./manifest.json"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(CORE.map(function (u) {
        return c.add(new Request(u, { cache: "reload" })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE && k.indexOf("vocab-shell-") === 0) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;               /* AI proxy, dictionary mirror: untouched */
  if (url.pathname.slice(-19) === "/dictionary.json.gz") return; /* the page caches this one itself */

  var isManifest = url.pathname.slice(-14) === "/manifest.json";
  if (req.mode === "navigate" || isManifest) {
    var key = isManifest ? "./manifest.json" : "./index.html";
    e.respondWith(
      fetch(req, { cache: "no-cache" }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return caches.match(key).then(function (hit) {
          if (hit) return hit;
          return isManifest ? undefined : caches.match("./");
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
