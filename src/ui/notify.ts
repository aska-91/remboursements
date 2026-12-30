/** System notifications, shown by this device only: nothing goes through a server. */
export type Permission = "granted" | "denied" | "default" | "unsupported";

export function notificationPermission(): Permission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export async function askPermission(): Promise<Permission> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** Through the service worker when there is one (the only way on Android), else directly. Returns whether it was shown. */
export async function showNotification(title: string, body: string): Promise<boolean> {
  if (notificationPermission() !== "granted") return false;
  const options: NotificationOptions = { body, icon: "icon-192.png", tag: "mes-depenses-todo", lang: document.documentElement.lang || undefined };
  try {
    // Right after the first start the worker may not be active yet: wait for it, but not for ever.
    const sw = navigator.serviceWorker;
    const reg = sw ? await Promise.race([sw.ready, new Promise<undefined>((r) => setTimeout(r, 3000))]) : undefined;
    if (reg) {
      await reg.showNotification(title, options);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}
