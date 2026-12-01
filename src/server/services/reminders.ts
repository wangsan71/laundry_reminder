import type { AppDatabase } from "../db/types.js";
import type { Settings } from "../config.js";
import type { Env } from "../env.js";
import type { PushNotificationPayload } from "./push.js";
import { sendToUser } from "./push.js";
import { now } from "../util.js";
import type { Lang, ReminderKind, ReminderSource, ReminderStatus } from "../../../shared/types.js";

export interface ReminderRow {
  id: number;
  user_id: number;
  kind: ReminderKind;
  source: ReminderSource;
  status: ReminderStatus;
  interval_min: number | null;
  fire_count: number;
  next_fire_at: number;
  deadline_at: number | null;
  created_at: number;
}

export const SNOOZE_MIN = 10;
export const MIN_INTERVAL_MIN = 1;

export function buildNotification(
  r: Pick<ReminderRow, "id" | "kind" | "source" | "fire_count">,
  lang: Lang,
  baseUrl: string,
): PushNotificationPayload {
  const n = Math.max(1, r.fire_count);
  const zh = lang !== "en";
  let title: string;
  let body: string;
  if (r.source === "qr") {
    title = zh ? "有人提醒你取衣服" : "Clothes pickup reminder";
    body = zh ? "有人扫描了二维码，提醒你该取衣服了。" : "Someone scanned the QR code — your laundry is waiting.";
  } else if (r.kind === "once") {
    title = zh ? "该取衣服啦" : "Laundry ready!";
    body = zh ? "你设定的时间到了，记得去取衣服。" : "Your timer is up — go grab your clothes.";
  } else {
    title = zh ? `该取衣服啦（第 ${n} 次提醒）` : `Pick up your clothes (reminder ${n})`;
    body = zh ? "你还没确认取衣，间隔提醒持续中。" : "Still not picked up — repeating reminders are on.";
  }
  return { title, body, tag: `laundry-${r.id}`, url: `${baseUrl}/#/reminder/${r.id}`, timestamp: now() * 1000 };
}

/** Sent once when a "due" reminder passes the admin grace window and is force-completed. */
export function buildExpiredNotification(
  r: Pick<ReminderRow, "id">,
  lang: Lang,
  baseUrl: string,
): PushNotificationPayload {
  const zh = lang !== "en";
  const title = zh ? "已逾時自動關閉" : "Auto-closed (overdue)";
  const body = zh
    ? "提醒超過寬限期仍未確認取衣，系統已自動關閉。"
    : "The pickup was not confirmed within the grace period — the reminder was closed automatically.";
  return { title, body, tag: `laundry-${r.id}`, url: `${baseUrl}/#/reminder/${r.id}`, timestamp: now() * 1000 };
}

export async function createReminder(
  db: AppDatabase,
  input: { userId: number; kind: ReminderKind; source: ReminderSource; minutes: number; settings: Settings; userLang: Lang },
): Promise<ReminderRow> {
  const t = now();
  const intervalMin = Math.max(MIN_INTERVAL_MIN, Math.round(input.minutes));
  let nextFireAt: number;
  let deadlineAt: number | null = null;
  if (input.kind === "once") {
    nextFireAt = t + intervalMin * 60;
  } else {
    nextFireAt = t + intervalMin * 60;
    deadlineAt = t + input.settings.repeatMaxMinutes * 60;
  }
  await db.run(
    "INSERT INTO reminders (user_id, kind, source, status, interval_min, fire_count, next_fire_at, deadline_at, created_at) VALUES (?, ?, ?, 'armed', ?, 0, ?, ?, ?)",
    [input.userId, input.kind, input.source, input.kind === "once" ? null : intervalMin, nextFireAt, deadlineAt, t],
  );
  const row = await db.get<ReminderRow>("SELECT * FROM reminders WHERE user_id = ? ORDER BY id DESC LIMIT 1", [input.userId]);
  if (!row) throw new Error("reminder creation failed");
  await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'created', ?)", [row.id, input.userId, t]);
  await bumpCounter(db, "reminder_created");
  return row;
}

async function bumpCounter(db: AppDatabase, field: "reminder_created" | "qr_trigger"): Promise<void> {
  const date = new Date(now() * 1000).toISOString().slice(0, 10);
  await db.run(
    `INSERT INTO stats_daily (date, api_requests, push_sent, push_failed, push_cleaned, reminder_created, qr_trigger)
     VALUES (?, 0, 0, 0, 0, 0, 0) ON CONFLICT (date) DO UPDATE SET ${field} = ${field} + 1`,
    [date],
  );
}

/** Nudges belonging to the current event = QR rows created after the event's own row (id is monotonic; same-second timestamps would collide). */
export async function countQrNudgesInEvent(db: AppDatabase, userId: number, eventRowId: number): Promise<number> {
  const row = await db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM reminders WHERE user_id = ? AND source = 'qr' AND id > ?",
    [userId, eventRowId],
  );
  return row?.c ?? 0;
}

export async function getActiveReminder(db: AppDatabase, userId: number): Promise<ReminderRow | undefined> {
  return db.get<ReminderRow>(
    "SELECT * FROM reminders WHERE user_id = ? AND status IN ('armed', 'repeating', 'due') ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
}

/** QR nudges are single-shot; the per-user interval is the cooldown until the next nudge. */
export async function fireQrNow(
  db: AppDatabase,
  env: Env,
  user: { id: number; lang: string },
  baseUrl: string,
): Promise<ReminderRow> {
  const t = now();
  await db.run(
    "INSERT INTO reminders (user_id, kind, source, status, interval_min, fire_count, next_fire_at, deadline_at, created_at) VALUES (?, 'once', 'qr', 'armed', NULL, 0, ?, NULL, ?)",
    [user.id, t, t],
  );
  const row = await db.get<ReminderRow>("SELECT * FROM reminders WHERE user_id = ? ORDER BY id DESC LIMIT 1", [user.id]);
  if (!row) throw new Error("qr reminder creation failed");
  await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'created', ?)", [row.id, user.id, t]);
  await bumpCounter(db, "reminder_created");
  await bumpCounter(db, "qr_trigger");
  const notif = buildNotification({ ...row, fire_count: 1 }, user.lang === "en" ? "en" : "zh-CN", baseUrl);
  await sendToUser(db, env, user.id, notif, 3600);
  await db.run("UPDATE reminders SET status = 'done', fire_count = 1 WHERE id = ?", [row.id]);
  await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'fired', ?)", [row.id, user.id, t]);
  return { ...row, status: "done", fire_count: 1 };
}

export async function hasActiveReminder(db: AppDatabase, userId: number): Promise<boolean> {
  return (await getActiveReminder(db, userId)) !== undefined;
}

export async function listActive(db: AppDatabase, userId: number): Promise<ReminderRow[]> {
  return db.all<ReminderRow>(
    "SELECT * FROM reminders WHERE user_id = ? AND status IN ('armed', 'repeating', 'due') ORDER BY next_fire_at ASC",
    [userId],
  );
}

export async function markDone(db: AppDatabase, reminder: ReminderRow): Promise<void> {
  const t = now();
  await db.run("UPDATE reminders SET status = 'done' WHERE id = ? AND user_id = ?", [reminder.id, reminder.user_id]);
  await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'done', ?)", [reminder.id, reminder.user_id, t]);
}

export async function snooze(db: AppDatabase, reminder: ReminderRow): Promise<void> {
  if (reminder.status !== "armed" && reminder.status !== "repeating") return;
  const t = now();
  await db.run("UPDATE reminders SET next_fire_at = ? WHERE id = ? AND user_id = ?", [t + SNOOZE_MIN * 60, reminder.id, reminder.user_id]);
  await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'snooze', ?)", [reminder.id, reminder.user_id, t]);
}

export async function history(db: AppDatabase, userId: number, limit = 30): Promise<{ id: number; reminder_id: number; type: string; at: number; source: ReminderSource; kind: ReminderKind }[]> {
  return db.all(
    `SELECT e.id, e.reminder_id, e.type, e.at, r.source, r.kind
     FROM reminder_events e JOIN reminders r ON r.id = e.reminder_id
     WHERE e.user_id = ? ORDER BY e.at DESC LIMIT ?`,
    [userId, limit],
  );
}
