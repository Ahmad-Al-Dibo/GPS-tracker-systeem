// Service worker — Web Push (feature 4.7).
// Toont push-berichten als de tab dicht is en opent de app bij klikken.
// Statisch bestand: geen build, geen imports.

self.addEventListener("install", () => {
  // Direct actief na installatie (geen wachten op oudere SW).
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = { title: "GPS Manager", body: "" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        data = {
          title: String(parsed.title ?? data.title),
          body: String(parsed.body ?? ""),
        };
      }
    }
  } catch {
    // Geen JSON — ruwe tekst tonen.
    data.body = event.data ? event.data.text() : "";
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "gps-manager",
      renotify: true,
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // Bestaand venster focuseren anders openen.
      for (const client of list) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("/app/notifications");
      return undefined;
    })
  );
});
