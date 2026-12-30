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
  const options: NotificationOptions = { body, icon: "icon-192.png", badge: "icon-192.png", tag: "mes-depenses-todo", lang: document.documentElement.lang || undefined };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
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
