/* Elrashedy dictionary — offline shell (v2).
   The app opens with no network, and a new build never swaps itself in: the cached page
   is what is served, and it only changes when the page hands the freshly downloaded copy
   over (his tap on تحديث) and then reloads once.

   v2 exists because v1 could be handed half a page: the update code stored the first
   ~131 KB of the file, the worker cached it, and every open after that painted the
   background with nothing on it. Now nothing goes into the cache unless it is a whole
   page, and a cached copy that is not a whole page is thrown away and fetched again. */
var CACHE = "elrashedy-shell-v2";
var INDEX = new URL("./index.html", self.location.href).href;
var STAMP_RE = /<meta\s+name=["']app-build["']\s+content=["'][^"']+["']/i;
var MUSIC = new URL("./akatsuki.mp3", self.location.href).href;

/* a whole page ends with </html> and carries the build stamp */
function wholePage(text) {
  var t = String(text || "");
  if (t.length < 20000) return false;
  var end = t.replace(/\s+$/, "");
  if (end.slice(-7).toLowerCase() !== "</html>") return false;
  return STAMP_RE.test(t);
}

function saveShell(res) {
  try {
    if (!res || !res.ok) return;
    var copy = res.clone();
    caches.open(CACHE).then(function (c) { return c.put(INDEX, copy); }).catch(function () {});
  } catch (e) {}
}

/* network first for the shell, only when there is no usable cached page */
function shellFromNetwork(req) {
  return fetch(req).then(function (res) {
    if (res && res.ok) saveShell(res);
    return res;
  }).catch(function () { return caches.match(INDEX, { ignoreSearch: true }); });
}

/* The Akatsuki theme track lives on the device and is answered range by range.
   A player that asks for bytes gets a real 206 with Content-Range, because a plain
   cached 200 is what makes a cached track refuse to play on some phones. With no
   Range header it gets the whole file as a 200. Nothing is ever stored unless it is
   a complete 200: a 206 can not go into the cache at all. */
function musicFull() {
  return caches.match(MUSIC, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    return fetch(MUSIC, { cache: "reload" }).then(function (res) {
      if (!res || !res.ok || res.status !== 200) return null;
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(MUSIC, copy); }).catch(function () {});
      return res;
    }).catch(function () { return null; });
  }).catch(function () { return null; });
}

function musicAnswer(req) {
  return musicFull().then(function (full) {
    if (!full) return fetch(req).catch(function () { return new Response("", { status: 504 }); });
    return full.blob().then(function (blob) {
      var size = blob.size;
      var head = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes" };
      var want = req.headers.get("range");
      if (!want) {
        head["Content-Length"] = String(size);
        return new Response(blob, { status: 200, headers: head });
      }
      var m = /bytes\s*=\s*(\d*)\s*-\s*(\d*)/i.exec(want);
      var start = 0, end = size - 1;
      if (m) {
        if (m[1] === "" && m[2] !== "") {
          start = Math.max(0, size - parseInt(m[2], 10));
        } else {
          start = parseInt(m[1] || "0", 10);
          if (m[2] !== "") end = Math.min(size - 1, parseInt(m[2], 10));
        }
      }
      if (isNaN(start) || isNaN(end) || start > end || start >= size) {
        return new Response("", { status: 416, headers: { "Content-Range": "bytes */" + size, "Accept-Ranges": "bytes" } });
      }
      head["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
      head["Content-Length"] = String(end - start + 1);
      return new Response(blob.slice(start, end + 1), { status: 206, headers: head });
    });
  }).catch(function () { return new Response("", { status: 504 }); });
}

self.addEventListener("install", function (e) {
  /* no skipWaiting: a new worker waits until every tab is closed */
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* The build already on the device stays. A new worker must never download a newer
         page by itself - that is what made the app update without his tap. Only a device
         with no copy at all gets one here, so the very first open still works offline. */
      return c.match(INDEX, { ignoreSearch: true }).then(function (have) {
        if (have) return null;
        return c.add(INDEX).catch(function () {});
      }).then(function () {
        return c.add("./manifest.json").catch(function () {});
      });
    }).then(function () {
      /* the Akatsuki theme track: kept on the device so it plays with no network.
         It is optional on purpose - if the file is not there yet, install still succeeds. */
      return caches.open(CACHE).then(function (c) {
        return fetch(MUSIC, { cache: "reload" }).then(function (res) {
          if (res && res.ok && res.status === 200) return c.put(MUSIC, res);
        }).catch(function () {});
      }).catch(function () {});
    }).catch(function () {})
  );
});

self.addEventListener("activate", function (e) {
  /* the old cache goes, and with it any half page a previous worker stored */
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); }).catch(function () {})
  );
});

/* the page sends the newest copy here after his tap, then reloads once */
self.addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.type !== "PUT") return;
  function reply(ok) { try { if (e.ports && e.ports[0]) e.ports[0].postMessage({ ok: ok }); } catch (err) {} }
  /* never store something that is not a whole page */
  if (typeof d.body !== "string" || !wholePage(d.body)) { reply(false); return; }
  var url = INDEX;
  try { if (d.url) url = new URL(d.url, self.location.href).href; } catch (err) { url = INDEX; }
  var body = new Response(d.body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all([c.put(url, body.clone()), c.put(INDEX, body.clone())]);
    }).then(function () { reply(true); }).catch(function () { reply(false); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  /* the version check, the download and the way back in always go to the network */
  if (url.search.indexOf("nocache=") > -1 || url.search.indexOf("raw=") > -1) return;

  var isShell = req.mode === "navigate" || /\/$/.test(url.pathname) || /\/index\.html$/.test(url.pathname);
  if (isShell) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || caches.match(INDEX, { ignoreSearch: true });
      }).then(function (hit) {
        if (!hit) return shellFromNetwork(req);
        /* a cached copy that is not a whole page is useless: drop it and go to the network */
        return hit.clone().text().then(function (t) {
          if (wholePage(t)) return hit;
          return caches.open(CACHE).then(function (c) {
            return c.delete(req, { ignoreSearch: true }).catch(function () {}).then(function () {
              return c.delete(INDEX, { ignoreSearch: true }).catch(function () {});
            });
          }).then(function () { return shellFromNetwork(req); });
        }).catch(function () { return shellFromNetwork(req); });
      })
    );
    return;
  }

  /* the Akatsuki theme track: the copy on the device wins, answered range by range */
  if (url.pathname.indexOf("akatsuki.mp3") > -1) {
    e.respondWith(musicAnswer(req));
    return;
  }

  /* everything else: try the network, keep a copy, fall back to the cache offline */
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.status === 200) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () { return caches.match(req, { ignoreSearch: true }); })
  );
});
