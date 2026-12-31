// Loaded by the generated service worker: tapping the notification opens (or brings back) the app.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const home = self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      // Other sites can share this address (github.io/another-project): only a window of this app is brought back.
      const own = list.filter((c) => c.url.startsWith(home));
      const best = own.find((c) => c.visibilityState === "visible") || own[0];
      try {
        if (best) return await best.focus();
      } catch {
        // refused by the browser: a new window instead
      }
      return self.clients.openWindow(home);
    }),
  );
});
