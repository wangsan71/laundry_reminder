import type { AppDatabase } from "./db/types.js";
import type { Env } from "./env.js";
import { getSettings } from "./config.js";
import { buildNotification, type ReminderRow } from "./services/reminders.js";
import { sendToUser } from "./services/push.js";
import { cleanupRateLimits } from "./services/ratelimit.js";
import { now } from "./util.js";

interface DueRow extends ReminderRow {
  lang: string;
  username: string;
}

function baseUrl(c: { req: { url: string } }): string {
  const u = new URL(c.req.url);
  return u.origin;
}

/**
 * One scheduler tick: claim due reminders with an optimistic-lock UPDATE
 * (next_fire_at + fire_count in WHERE), then push. Safe to run concurrently.
 */
export async function runDueReminders(db: AppDatabase, env: Env, origin: string): Promise<void> {
  const settings = await getSettings(db);
  const t = now();
  const due = await db.all<DueRow>(
    `SELECT r.*, u.lang, u.username FROM reminders r JOIN users u ON u.id = r.user_id
     WHERE r.status IN ('armed', 'repeating') AND r.next_fire_at <= ? ORDER BY r.next_fire_at ASC LIMIT 50`,
    [t],
  );
  for (const r of due) {
    const newFireCount = r.fire_count + 1;
    const overCount = r.kind === "repeat" && newFireCount >= settings.repeatMaxCount;
    const overDeadline = r.deadline_at !== null && r.deadline_at <= t;
    const isLast = r.kind === "once" || overCount || overDeadline;
    const nextStatus = isLast ? (r.kind === "once" ? "done" : "stopped") : "repeating";
    const nextFireAt = r.kind === "once" || isLast ? r.next_fire_at : t + (r.interval_min ?? 5) * 60;
    const claim = await db.run(
      "UPDATE reminders SET status = ?, fire_count = ?, next_fire_at = ? WHERE id = ? AND status = ? AND fire_count = ? AND next_fire_at = ?",
      [nextStatus, newFireCount, nextFireAt, r.id, r.status, r.fire_count, r.next_fire_at],
    );
    if (claim.changes !== 1) continue; // lost the race — another tick has it
    await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'fired', ?)", [r.id, r.user_id, t]);
    if (isLast && r.kind === "repeat") {
      await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'stopped', ?)", [r.id, r.user_id, t]);
    }
    const payload = buildNotification({ ...r, fire_count: newFireCount }, r.lang === "en" ? "en" : "zh-CN", origin);
    const ttl = r.kind === "once" ? 3600 : Math.max(60, ((r.interval_min ?? 5) * 60) - 5);
    await sendToUser(db, env, r.user_id, payload, ttl);
  }
  // housekeeping
  await db.run("DELETE FROM sessions WHERE expires_at < ?", [t - 86400]);
  await db.run("DELETE FROM password_resets WHERE expires_at < ?", [t - 86400]);
  await cleanupRateLimits(db);
}

export { baseUrl };
