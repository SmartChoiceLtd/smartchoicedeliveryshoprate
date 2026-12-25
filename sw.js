// Service worker for the driver app.
//  1. Offline order queue: if a driver submits a delivery with no signal, it is saved on the phone and sent
//     automatically when the signal returns. The form shows "Saved offline" (it reads {queued:true}).
//  2. Lets the driver app open with no signal (network first, so a driver always gets the newest version when online).
// It touches nothing else: other API calls, and orders sent from other pages, pass straight through.

var CACHE = 'scd-driver-v4';
var PRECACHE = ['/driver.html', '/icon.svg'];
var DB_NAME = 'scd-queue';
var DB_VERSION = 1;
var STORE = 'pending-orders';
var flushing = null;

function openDB() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = function (e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = function (e) { resolve(e.target.result); };
    req.onerror = function (e) { reject(e.target.error); };
  });
}
function dbDo(mode, fn) {
  return openDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, mode);
      var req = fn(tx.objectStore(STORE));
      tx.oncomplete = function () { resolve(req && req.result); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error); };
    });
  });
}
function queueOrder(payload) { return dbDo('readwrite', function (s) { return s.add({ payload: payload, queued_at: new Date().toISOString(), tries: 0, failed: false, error: '' }); }); }
function allQueued() { return dbDo('readonly', function (s) { return s.getAll(); }); }
function removeQueued(id) { return dbDo('readwrite', function (s) { return s.delete(id); }); }
function updateQueued(item) { return dbDo('readwrite', function (s) { return s.put(item); }); }

function tellClients(msg) {
  return self.clients.matchAll({ includeUncontrolled: true }).then(function (cs) { cs.forEach(function (c) { c.postMessage(msg); }); });
}
function status() {
  return allQueued().then(function (items) {
    var failed = items.filter(function (i) { return i.failed; });
    return { type: 'QUEUE_STATUS', count: items.length - failed.length, failed: failed.length };
  });
}

// Send queued orders one at a time, oldest first. Only one flush runs at a time, so an order can never be sent twice by
// two overlapping flushes. A network failure stops the run (still offline, try again later). A rejection from the
// server (a 4xx other than 408/429) is kept and marked failed so it is not retried forever and not silently lost.
function flushQueue() {
  if (flushing) return flushing;
  flushing = allQueued().then(function (items) {
    items.sort(function (a, b) { return a.id - b.id; });
    var chain = Promise.resolve(true);
    items.forEach(function (item) {
      chain = chain.then(function (keepGoing) {
        if (!keepGoing || item.failed) return keepGoing;
        return fetch('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-queued-replay': '1' },
          body: JSON.stringify(item.payload)
        }).then(function (res) {
          if (res.ok) return removeQueued(item.id).then(function () { return true; });
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
            return res.text().then(function (t) {
              item.failed = true; item.error = 'Status ' + res.status + ' ' + String(t).slice(0, 200);
              return updateQueued(item);
            }).then(function () { return true; });
          }
          item.tries = (item.tries || 0) + 1;
          return updateQueued(item).then(function () { return false; }); // server trouble: stop, try again later
        }).catch(function () { return false; }); // no signal: stop, try again later
      });
    });
    return chain;
  }).then(function () { return status(); }).then(tellClients).catch(function () {}).then(function () { flushing = null; });
  return flushing;
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(PRECACHE); }).catch(function () {}));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); }).then(flushQueue)
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // A delivery submitted from the driver form: send it, or keep it on the phone if there is no signal.
  if (req.method === 'POST' && url.pathname === '/api/orders') {
    e.respondWith(
      req.clone().json().catch(function () { return null; }).then(function (payload) {
        if (!payload || payload.source !== 'driver_form') return fetch(req); // not from the driver form: leave alone
        return fetch(req).then(function (res) {
          if (res.ok) flushQueue(); // we have signal, so send anything waiting too
          return res;
        }).catch(function () {
          return queueOrder(payload).then(function (id) {
            status().then(tellClients);
            return new Response(JSON.stringify({ success: true, queued: true, queue_id: id, message: 'Saved offline - will send when signal returns' }), {
              status: 202, headers: { 'content-type': 'application/json' }
            });
          });
        });
      })
    );
    return;
  }

  // The driver app page itself: newest version when online, last saved copy when not.
  var isApp = req.method === 'GET' && (req.mode === 'navigate') && (url.pathname === '/driver.html' || url.pathname.indexOf('/driver/') === 0);
  if (isApp) {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) { return hit || caches.match('/driver.html'); });
      })
    );
    return;
  }
  // Everything else (other API calls, other pages, maps, photos) is not touched.
});

self.addEventListener('sync', function (e) {
  if (e.tag === 'flush-orders') e.waitUntil(flushQueue());
});

self.addEventListener('message', function (e) {
  var t = e.data && e.data.type;
  if (t === 'FLUSH_QUEUE') e.waitUntil(flushQueue());
  else if (t === 'QUEUE_STATUS_REQUEST') e.waitUntil(status().then(tellClients));
  else if (t === 'CLEAR_FAILED') e.waitUntil(allQueued().then(function (items) {
    return Promise.all(items.filter(function (i) { return i.failed; }).map(function (i) { return removeQueued(i.id); }));
  }).then(function () { return status(); }).then(tellClients));
});
