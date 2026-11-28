import { buildPushPayload } from "@block65/webcrypto-web-push";
import type { AppDatabase } from "../db/types.js";
import type { Env } from "../env.js";
import { now, utcDate } from "../util.js";

export interface PushNotificationPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  timestamp?: number;
}

interface SubRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Declarative Web Push JSON (RFC 8030 + web_push:8030); also parsed by our SW fallback. */
function serialize(payload: PushNotificationPayload): string {
  const o: Record<string, unknown> = { title: payload.title, body: payload.body };
  if (payload.url) o.url = payload.url;
  if (payload.tag) o.tag = payload.tag;
  if (payload.timestamp) o.timestamp = payload.timestamp;
  return JSON.stringify(o);
}

async function bumpStats(db: AppDatabase, fields: Partial<{ push_sent: number; push_failed: number; push_cleaned: number }>): Promise<void> {
  const date = utcDate(now());
  const cols = Object.keys(fields);
  if (cols.length === 0) return;
  const sets = cols.map((c) => `${c} = ${c} + ?`).join(", ");
  await db.run(
    `INSERT INTO stats_daily (date, api_requests, push_sent, push_failed, push_cleaned, reminder_created, qr_trigger)
     VALUES (?, 0, 0, 0, 0, 0, 0) ON CONFLICT (date) DO UPDATE SET ${sets}`,
    [date, ...cols.map((c) => fields[c as keyof typeof fields] ?? 0)],
  );
}

export async function sendToUser(
  db: AppDatabase,
  env: Env,
  userId: number,
  payload: PushNotificationPayload,
  ttlSec: number,
): Promise<{ sent: number; failed: number; cleaned: number }> {
  const subs = await db.all<SubRow>(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
    [userId],
  );
  let sent = 0;
  let failed = 0;
  let cleaned = 0;
  const vapid = {
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
  await Promise.allSettled(
    subs.map(async (s) => {
      try {
        const built = await buildPushPayload(
          { data: serialize(payload), options: { ttl: Math.max(1, ttlSec), urgency: "high" } },
          { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } },
          vapid,
        );
        const res = await fetch(s.endpoint, built);
        if (res.status === 404 || res.status === 410) {
          await db.run("DELETE FROM push_subscriptions WHERE id = ?", [s.id]);
          cleaned++;
        } else if (res.ok) {
          sent++;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }),
  );
  await bumpStats(db, { push_sent: sent, push_failed: failed, push_cleaned: cleaned });
  return { sent, failed, cleaned };
}
