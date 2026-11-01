import { api } from "../api.js";

// One "notifications" concept, two surfaces:
//  • tab visible & focused → App plays a sound / raises an in-tab Notification
//    (gated on localStorage "hearth.notify" — the flag flipped here)
//  • no open tab → web push through the service worker (sw.js)
// Both toggles (Sidebar bell, Settings → Notifications) drive this same
// helper so they can never disagree.

const FLAG = "hearth.notify";

export function notificationsEnabled() {
  try {
    return localStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

export function setNotificationsFlag(on) {
  try {
    localStorage.setItem(FLAG, on ? "1" : "0");
  } catch {
    /* private mode — in-tab path degrades, push still works */
  }
}

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

// Turn notifications on: ask permission once, subscribe this browser to
// push, flip the in-tab flag. Returns { ok, permission } — callers toast.
export async function enableNotifications() {
  if (!pushSupported()) return { ok: false, permission: "unsupported" };
  try {
    let permission = Notification.permission;
    if (permission === "default") permission = await Notification.requestPermission();
    if (permission !== "granted") return { ok: false, permission };

    const { publicKey } = await api.pushVapidKey();
    if (!publicKey) {
      // server has no VAPID keys — in-tab notifications still work
      setNotificationsFlag(true);
      return { ok: true, permission, push: false };
    }
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
    await api.pushSubscribe(sub.toJSON());
    setNotificationsFlag(true);
    return { ok: true, permission, push: true };
  } catch (e) {
    return { ok: false, error: e?.message || "Couldn't enable notifications" };
  }
}

// Turn off: unsubscribe this endpoint + drop the in-tab flag. Never throws —
// a half-broken push setup shouldn't block turning notifications off.
export async function disableNotifications() {
  setNotificationsFlag(false);
  if (!pushSupported()) return { ok: true };
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.pushUnsubscribe(sub.toJSON()).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

// Current state for the Settings toggle: { supported, permission, subscribed }
export async function notificationsState() {
  if (!pushSupported()) return { supported: false, permission: "unsupported", subscribed: false, enabled: notificationsEnabled() };
  const permission = Notification.permission;
  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    subscribed = !!sub;
  } catch {
    /* SW not ready yet */
  }
  return { supported: true, permission, subscribed, enabled: notificationsEnabled() || subscribed };
}
