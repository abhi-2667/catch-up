// Catch Up service worker: web push display + click routing + offline shell.
// Keep it tiny — it's the only code that runs when the tab is closed.

const SHELL = "hearth-shell-v4";

// precache the app shell so the app opens offline
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(["/", "/manifest.webmanifest"]))
      .catch(() => {}) // first visit offline is fine to fail
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("hearth-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// navigations: network-first, fall back to the cached shell when offline.
// (hashed /assets/* are immutable → cache-first below.)
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put("/", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req, copy)).catch(() => {});
            return res;
          })
      )
    );
  }
});

// ---- web push -------------------------------------------------------------
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Catch Up", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Catch Up", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      // one notification per conversation; a new message replaces the old
      tag: data.tag || "catch-up",
      data: { channelId: data.channelId, followUpId: data.followUpId },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const channelId = event.notification.data?.channelId;
  const followUpId = event.notification.data?.followUpId;
  event.waitUntil(
    (async () => {
      // focus an existing window if there is one, else open a fresh one
      const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        if ("focus" in client) {
          client.postMessage(followUpId ? { type: "catch-up:open-follow-up", followUpId } : { type: "hearth:open-channel", channelId });
          return client.focus();
        }
      }
      return clients.openWindow(followUpId
        ? "/?followUp=" + encodeURIComponent(followUpId)
        : channelId ? `/c/${channelId}` : "/");
    })()
  );
});
