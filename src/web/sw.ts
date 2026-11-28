/* Service worker: push fallback rendering (non-declarative path) + notification click. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const sw = self as any;

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  timestamp?: number;
}

sw.addEventListener("install", () => {
  sw.skipWaiting();
});

sw.addEventListener("activate", (event: { waitUntil(p: Promise<unknown>): void }) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener("push", (event: { data?: { json(): unknown; text(): string }; waitUntil(p: Promise<unknown>): void }) => {
  let payload: PushPayload = {};
  try {
    payload = (event.data?.json() ?? {}) as PushPayload;
  } catch {
    payload = { title: "取衣提醒 / Laundry Reminder", body: event.data?.text() ?? "" };
  }
  const show = sw.registration.showNotification(payload.title || "取衣提醒 / Laundry Reminder", {
    body: payload.body || "",
    tag: payload.tag,
    data: { url: payload.url || "/" },
    timestamp: payload.timestamp,
  });
  event.waitUntil(show);
});

sw.addEventListener(
  "notificationclick",
  (event: { notification: Notification & { data?: { url?: string } }; waitUntil(p: Promise<unknown>): void; notification_?: never }) => {
    event.notification.close();
    const url = event.notification.data?.url || "/";
    event.waitUntil(
      sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list: WindowClientLike[]) => {
        for (const client of list) {
          client.navigate(url);
          return client.focus();
        }
        return sw.clients.openWindow(url);
      }),
    );
  },
);

interface WindowClientLike {
  navigate(url: string): Promise<unknown>;
  focus(): Promise<unknown>;
}
