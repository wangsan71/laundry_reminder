import type { AppDatabase } from "./db/types.js";
import { now } from "./util.js";

export interface Settings {
  registerDailyLimit: number; // 0 = unlimited
  registerTotalLimit: number; // 0 = unlimited
  qrEventLimit: number; // admin ceiling for per-event QR nudges
  repeatMaxCount: number;
  repeatMaxMinutes: number;
  graceMinutes: number; // force-complete a "due" reminder this long after it reached zero
}

export const DEFAULT_SETTINGS: Settings = {
  registerDailyLimit: 200,
  registerTotalLimit: 0,
  qrEventLimit: 3,
  repeatMaxCount: 10,
  repeatMaxMinutes: 120,
  graceMinutes: 30,
};

const KEY_MAP: Record<keyof Settings, string> = {
  registerDailyLimit: "register_daily_limit",
  registerTotalLimit: "register_total_limit",
  qrEventLimit: "qr_event_limit_max",
  repeatMaxCount: "repeat_max_count",
  repeatMaxMinutes: "repeat_max_minutes",
  graceMinutes: "grace_minutes",
};

export async function getSettings(db: AppDatabase): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>("SELECT key, value FROM settings");
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    for (const [jsKey, dbKey] of Object.entries(KEY_MAP)) {
      if (dbKey === r.key) {
        const n = Number.parseInt(r.value, 10);
        if (Number.isFinite(n)) (out as Record<string, number>)[jsKey] = n;
      }
    }
  }
  return out;
}

export async function patchSettings(db: AppDatabase, patch: Partial<Settings>): Promise<void> {
  const t = now();
  for (const [jsKey, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const dbKey = KEY_MAP[jsKey as keyof Settings];
    await db.run(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [dbKey, String(value), t],
    );
  }
}
