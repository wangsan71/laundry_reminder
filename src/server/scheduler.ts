import type { AppDatabase } from "./db/types.js";
import type { Env } from "./env.js";
import { getSettings } from "./config.js";
import { buildExpiredNotification, buildNotification, type ReminderRow } from "./services/reminders.js";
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
 * One scheduler tick, two passes:
 * A. Fire armed/repeating reminders that reached their time. A "once"
 *    reminder goes to "due" (awaiting pickup) instead of completing — the
 *    owner (or the grace window below) decides when it ends.
 * B. Force-complete "due" reminders whose next_fire_at is older than the
 *    admin grace window: status "expired", one push.
 * Both claim rows with an optimistic-lock UPDATE (next_fire_at + fire_count
 * in WHERE). Safe to run concurrently.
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
    const nextStatus = isLast ? (r.kind === "once" ? "due" : "stopped") : "repeating";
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
  const graceSec = settings.graceMinutes * 60;
  const pastGrace = await db.all<DueRow>(
    `SELECT r.*, u.lang, u.username FROM reminders r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'due' AND r.next_fire_at + ? <= ? ORDER BY r.next_fire_at ASC LIMIT 50`,
    [graceSec, t],
  );
  for (const r of pastGrace) {
    // Claim keys on status='due', so a manual "done" that lands between the
    // SELECT and this UPDATE wins cleanly.
    const claim = await db.run(
      "UPDATE reminders SET status = 'expired' WHERE id = ? AND status = 'due' AND fire_count = ? AND next_fire_at = ?",
      [r.id, r.fire_count, r.next_fire_at],
    );
    if (claim.changes !== 1) continue;
    await db.run("INSERT INTO reminder_events (reminder_id, user_id, type, at) VALUES (?, ?, 'expired', ?)", [r.id, r.user_id, t]);
    const payload = buildExpiredNotification(r, r.lang === "en" ? "en" : "zh-CN", origin);
    await sendToUser(db, env, r.user_id, payload, 3600);
  }
  // housekeeping
  await db.run("DELETE FROM sessions WHERE expires_at < ?", [t - 86400]);
  await db.run("DELETE FROM password_resets WHERE expires_at < ?", [t - 86400]);
  await cleanupRateLimits(db);
}

export { baseUrl };
