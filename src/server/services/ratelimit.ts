import type { AppDatabase } from "../db/types.js";
import { now } from "../util.js";

/**
 * Fixed-window counter in the rate_limits table.
 * Returns the count after increment; caller decides the limit.
 */
export async function consume(db: AppDatabase, key: string, windowSec: number): Promise<number> {
  const t = now();
  const windowStart = Math.floor(t / windowSec) * windowSec;
  await db.run(
    "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1",
    [key, windowStart],
  );
  const row = await db.get<{ count: number }>(
    "SELECT count FROM rate_limits WHERE key = ? AND window_start = ?",
    [key, windowStart],
  );
  return row?.count ?? 1;
}

export async function currentCount(db: AppDatabase, key: string, windowSec: number): Promise<number> {
  const t = now();
  const windowStart = Math.floor(t / windowSec) * windowSec;
  const row = await db.get<{ count: number }>(
    "SELECT count FROM rate_limits WHERE key = ? AND window_start = ?",
    [key, windowStart],
  );
  return row?.count ?? 0;
}

/** True if a consume() just now would be allowed, without consuming. */
export async function wouldAllow(db: AppDatabase, key: string, windowSec: number, limit: number): Promise<boolean> {
  return (await currentCount(db, key, windowSec)) < limit;
}

/** Until-when is the window blocked (for cooldown display). */
export async function blockedUntil(db: AppDatabase, key: string, windowSec: number, limit: number): Promise<number | null> {
  const t = now();
  const windowStart = Math.floor(t / windowSec) * windowSec;
  const row = await db.get<{ count: number }>(
    "SELECT count FROM rate_limits WHERE key = ? AND window_start = ?",
    [key, windowStart],
  );
  if (!row || row.count < limit) return null;
  return windowStart + windowSec;
}

/**
 * Sliding cooldown for limit-1 keys: `window_start` stores the timestamp of the
 * last successful action, so the block always lasts the full window from that
 * moment instead of ending at a fixed epoch-aligned boundary.
 */
export async function slidingBlockedUntil(db: AppDatabase, key: string, windowSec: number): Promise<number | null> {
  const t = now();
  const row = await db.get<{ last: number | null }>(
    "SELECT MAX(window_start) AS last FROM rate_limits WHERE key = ?",
    [key],
  );
  const last = row?.last ?? null;
  if (last === null || last + windowSec <= t) return null;
  return last + windowSec;
}

export async function markSliding(db: AppDatabase, key: string): Promise<void> {
  await db.run(
    "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1",
    [key, now()],
  );
}

export async function cleanupRateLimits(db: AppDatabase): Promise<void> {
  await db.run("DELETE FROM rate_limits WHERE window_start < ?", [now() - 86400]);
}

export function clientIp(c: { req: { header(name: string): string | undefined } }): string {
  return (
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-real-ip") ||
    (c.req.header("x-forwarded-for")?.split(",")[0]?.trim()) ||
    "unknown"
  );
}
