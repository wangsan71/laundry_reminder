import { api, type ServerConfig } from "./api.js";

export interface PushState {
  supported: boolean;
  standalone: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
}

export function isStandalone(): boolean {
  const n = navigator as Navigator & { standalone?: boolean };
  if (n.standalone) return true;
  return matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches;
}

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function getState(): Promise<PushState> {
  const supported = pushSupported();
  let subscribed = false;
  if (supported) {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    subscribed = !!sub;
  }
  return {
    supported,
    standalone: isStandalone(),
    permission: supported ? Notification.permission : "unsupported",
    subscribed,
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const b64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Ask permission (must be from a user gesture), subscribe, register with server.
 * Returns "ok" | "denied" | "unsupported" | "subscribe-failed".
 */
export async function enablePush(cfg: ServerConfig): Promise<"ok" | "denied" | "unsupported" | "subscribe-failed"> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "default") {
    const p = await Notification.requestPermission();
    if (p !== "granted") return "denied";
  } else if (Notification.permission === "denied") {
    return "denied";
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
      });
    } catch {
      return "subscribe-failed";
    }
  }
  const json = sub.toJSON();
  await api.post("/api/push/subscribe", {
    endpoint: json.endpoint,
    keys: json.keys,
    label: navigator.userAgent.slice(0, 60),
  });
  return "ok";
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.del("/api/push/subscribe", { endpoint: sub.endpoint });
    await sub.unsubscribe();
  }
}
