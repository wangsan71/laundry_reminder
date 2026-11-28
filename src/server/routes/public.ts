import { Hono } from "hono";
import { jsonBody } from "./body.js";
import type { Env } from "../env.js";
import type { AppDatabase } from "../db/types.js";
import { getSettings } from "../config.js";
import { blockedUntil, clientIp, consume, wouldAllow } from "../services/ratelimit.js";
import { verifyCaptcha } from "../services/captcha.js";
import { countQrNudgesInEvent, fireQrNow, getActiveReminder } from "../services/reminders.js";
import { now } from "../util.js";
import type { ScanInfo } from "../../../shared/types.js";

interface PubUser {
  id: number;
  nickname: string;
  reminders_enabled: number;
  status: string;
  lang: string;
  qr_interval_min: number;
  qr_message: string;
  qr_event_limit: number;
}

export function publicRoutes(db: AppDatabase, env: Env): Hono {
  const app = new Hono();

  app.get("/config", async (c) => {
    const settings = await getSettings(db);
    const sitekey = env.CAPTCHA_PROVIDER === "hcaptcha" ? env.HCAPTCHA_SITE_KEY : env.TURNSTILE_SITE_KEY;
    return c.json({
      vapidPublicKey: env.VAPID_PUBLIC_KEY,
      captchaSitekey: sitekey ?? null,
      defaults: { onceMin: 45, repeatMin: 5 },
      minIntervalMin: 1,
      qrEventMax: settings.qrEventLimit,
    });
  });

  async function findUser(publicId: string): Promise<PubUser | undefined> {
    return db.get<PubUser>("SELECT id, nickname, reminders_enabled, status, lang, qr_interval_min, qr_message, qr_event_limit FROM users WHERE public_id = ?", [publicId]);
  }

  app.get("/r/:pid", async (c) => {
    const u = await findUser(c.req.param("pid"));
    if (!u || u.status !== "active") {
      return c.json({ error: "not_found" }, 404) as unknown as Response;
    }
    const settings = await getSettings(db);
    const windowSec = Math.max(1, u.qr_interval_min) * 60;
    const winKey = `qr-win:${c.req.param("pid")}`;
    const activeRow = await getActiveReminder(db, u.id);
    const active = activeRow !== undefined;
    const limit = Math.min(u.qr_event_limit, settings.qrEventLimit);
    const used = activeRow ? await countQrNudgesInEvent(db, u.id, activeRow.id) : 0;
    const cooldownUntil = await blockedUntil(db, winKey, windowSec, 1);
    let disabledReason: ScanInfo["disabledReason"] = null;
    if (u.reminders_enabled !== 1) disabledReason = "off";
    else if (!active) disabledReason = "no_active";
    else if (used >= limit) disabledReason = "event_limit";
    else if (cooldownUntil) disabledReason = "cooldown";
    return c.json({
      nickname: u.nickname,
      remindersEnabled: u.reminders_enabled === 1,
      triggerDisabled: disabledReason !== null,
      disabledReason,
      cooldownUntil,
      hasActive: active,
      message: u.qr_message ?? "",
    } satisfies ScanInfo);
  });

  app.post("/r/:pid/trigger", async (c) => {
    const pid = c.req.param("pid");
    const u = await findUser(pid);
    if (!u || u.status !== "active") return c.json({ error: "not_found" }, 404);
    if (u.reminders_enabled !== 1) return c.json({ error: "reminders_off" }, 403);

    const ip = clientIp(c);
    const settings = await getSettings(db);
    const windowSec = Math.max(1, u.qr_interval_min) * 60;

    const activeRow = await getActiveReminder(db, u.id);
    if (!activeRow) return c.json({ error: "no_active" }, 403);
    const limit = Math.min(u.qr_event_limit, settings.qrEventLimit);
    const used = await countQrNudgesInEvent(db, u.id, activeRow.id);
    if (used >= limit) return c.json({ error: "event_limit" }, 429);
    // Cooldown window (per QR code) — checked before captcha so
    // repeated taps don't burn captcha tokens.
    if (!(await wouldAllow(db, `qr-win:${pid}`, windowSec, 1))) {
      return c.json({ error: "cooldown" }, 429);
    }

    if (!(await verifyCaptcha(env, (await jsonBody<{ captcha?: string }>(c)).captcha, ip))) {
      return c.json({ error: "captcha_failed" }, 400);
    }
    // Per-IP cap: one scanner can't hammer many accounts either.
    const ipCount = await consume(db, `qr-ip:${ip}`, 3600);
    if (ipCount > 10) return c.json({ error: "rate_limited" }, 429);
    const winCount = await consume(db, `qr-win:${pid}`, windowSec);
    if (winCount > 1) return c.json({ error: "cooldown" }, 429);

    const origin = new URL(c.req.url).origin;
    const base = (env.APP_BASE_URL || origin).replace(/\/$/, "");
    await fireQrNow(db, env, { id: u.id, lang: u.lang }, base);
    return c.json({ ok: true, remaining: Math.max(0, limit - used - 1) });
  });

  return app;
}
