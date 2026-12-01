import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { Env } from "../env.js";
import type { AppDatabase } from "../db/types.js";
import {
  checkAdminPassword, createSession, destroySession, isAdminSession, setSessionCookie, updatePassword,
} from "../auth.js";
import { getSettings, patchSettings, type Settings } from "../config.js";
import { clientIp, consume } from "../services/ratelimit.js";
import { jsonBody } from "./body.js";
import { verifyCaptcha } from "../services/captcha.js";
import { now, randomToken, sha256Hex } from "../util.js";

export function adminRoutes(db: AppDatabase, env: Env): Hono {
  const app = new Hono();

  app.post("/login", async (c) => {
    const ip = clientIp(c);
    const count = await consume(db, `admin-login-ip:${ip}`, 900);
    if (count > 5) return c.json({ error: "rate_limited" }, 429);
    const body = await jsonBody<{ password?: string; captcha?: string }>(c);
    if (!(await verifyCaptcha(env, body.captcha, ip))) return c.json({ error: "captcha_failed" }, 400);
    if (!(await checkAdminPassword(env, body.password ?? ""))) return c.json({ error: "bad_credentials" }, 401);
    const sess = await createSession(db, { admin: true });
    setSessionCookie(c, sess.token, true);
    return c.json({ ok: true });
  });

  app.post("/logout", async (c) => {
    await destroySession(c, db, true);
    return c.json({ ok: true });
  });

  const guard = async (c: any, next: () => Promise<void>) => {
    if (!(await isAdminSession(c, db))) return c.json({ error: "unauthorized" }, 401);
    await next();
  };
  app.use("*", guard);

  app.get("/stats", async (c) => {
    const t = now();
    const dayStart = Math.floor(t / 86400) * 86400;
    const totalUsers = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users");
    const todayNew = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?", [dayStart]);
    const trend = await db.all<{ d: string; c: number }>(
      "SELECT date(created_at, 'unixepoch') AS d, COUNT(*) AS c FROM users WHERE created_at >= ? GROUP BY d ORDER BY d",
      [t - 7 * 86400],
    );
    const activeByKind = await db.all<{ status: string; c: number }>(
      "SELECT status, COUNT(*) AS c FROM reminders WHERE status IN ('armed','repeating','due') GROUP BY status",
    );
    const todayCreated = await db.get<{ self: number; qr: number }>(
      `SELECT
         SUM(CASE WHEN source='self' THEN 1 ELSE 0 END) AS self,
         SUM(CASE WHEN source='qr' THEN 1 ELSE 0 END) AS qr
       FROM reminders WHERE created_at >= ?`,
      [dayStart],
    );
    const push = await db.get<{ date: string; push_sent: number; push_failed: number; push_cleaned: number }>(
      "SELECT * FROM stats_daily WHERE date = date(?, 'unixepoch')", [t],
    );
    const quota = await db.get<{ api_requests: number }>(
      "SELECT api_requests FROM stats_daily WHERE date = date(?, 'unixepoch')", [t],
    );
    const subs = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions");
    return c.json({
      users: { total: totalUsers?.c ?? 0, todayNew: todayNew?.c ?? 0, trend },
      reminders: {
        active: Object.fromEntries(activeByKind.map((r) => [r.status, r.c])),
        todayCreated: { self: todayCreated?.self ?? 0, qr: todayCreated?.qr ?? 0 },
      },
      push: {
        sent: push?.push_sent ?? 0, failed: push?.push_failed ?? 0,
        cleaned: push?.push_cleaned ?? 0, subscriptions: subs?.c ?? 0,
      },
      quota: env.RUNTIME === "node" ? { apiRequests: quota?.api_requests ?? 0, note: "node-local" } : { apiRequests: null, note: "cf-dashboard" },
      settings: await getSettings(db),
    });
  });

  app.get("/settings", async (c) => c.json(await getSettings(db)));

  app.patch("/settings", async (c) => {
    const body = await jsonBody<Partial<Settings>>(c);
    const patch: Partial<Settings> = {};
    const numeric = [
      "registerDailyLimit", "registerTotalLimit", "qrEventLimit",
      "repeatMaxCount", "repeatMaxMinutes", "graceMinutes",
    ] as (keyof Settings)[];
    for (const k of numeric) {
      const v = body[k];
      if (v !== undefined) {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n) || n < 0) return c.json({ error: `bad_${k}` }, 400);
        patch[k] = n as Settings[keyof Settings];
      }
    }
    if (patch.qrEventLimit !== undefined && patch.qrEventLimit < 1) return c.json({ error: "bad_qrEventLimit" }, 400);
    // No "never force" option: a due reminder must end in the owner's click or the clock.
    if (patch.graceMinutes !== undefined && (patch.graceMinutes < 1 || patch.graceMinutes > 1440)) {
      return c.json({ error: "bad_graceMinutes" }, 400);
    }
    await patchSettings(db, patch);
    return c.json(await getSettings(db));
  });

  app.get("/users", async (c) => {
    const q = c.req.query("q")?.trim();
    const page = Math.max(1, Number(c.req.query("page") ?? 1));
    const per = 25;
    const where = q ? "WHERE u.username LIKE ? OR u.nickname LIKE ?" : "";
    const params = q ? [`%${q}%`, `%${q}%`] : [];
    const rows = await db.all(
      `SELECT u.id, u.username, u.nickname, u.email, u.status, u.lang, u.created_at,
              (SELECT COUNT(*) FROM push_subscriptions s WHERE s.user_id = u.id) AS subscriptions
       FROM users u ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
      [...params, per, (page - 1) * per],
    );
    const total = await db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM users u ${where}`, params);
    return c.json({ users: rows, total: total?.c ?? 0, page });
  });

  const loadUser = (c: any) => db.get<{ id: number; status: string }>("SELECT id, status FROM users WHERE id = ?", [Number(c.req.param("id"))]);

  app.post("/users/:id/disable", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    await db.run("UPDATE users SET status = 'disabled' WHERE id = ?", [u.id]);
    await db.run("DELETE FROM sessions WHERE user_id = ?", [u.id]);
    return c.json({ ok: true });
  });

  app.post("/users/:id/enable", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    await db.run("UPDATE users SET status = 'active' WHERE id = ?", [u.id]);
    return c.json({ ok: true });
  });

  app.post("/users/:id/delete", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    await db.run("DELETE FROM reminders WHERE user_id = ?", [u.id]);
    await db.run("DELETE FROM users WHERE id = ?", [u.id]); // cascades subs/events/sessions/resets
    return c.json({ ok: true });
  });

  app.post("/users/:id/reset-qr", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    const pid = randomToken(12);
    await db.run("UPDATE users SET public_id = ? WHERE id = ?", [pid, u.id]);
    return c.json({ ok: true, publicId: pid });
  });

  // Password recovery is admin-issued and delivered out of band: no email.
  app.post("/users/:id/set-password", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    const body = await jsonBody<{ password?: string }>(c);
    const password = body.password ?? "";
    if (password.length < 1 || password.length > 128) return c.json({ error: "bad_password" }, 400);
    await updatePassword(db, u.id, password);
    await db.run("DELETE FROM sessions WHERE user_id = ? AND is_admin = 0", [u.id]); // log out everywhere
    return c.json({ ok: true });
  });

  // Single-use reset link, valid 24h: hand-offs happen in person, so the old
  // self-service 30-minute window would just force re-issuing.
  app.post("/users/:id/reset-link", async (c) => {
    const u = await loadUser(c);
    if (!u) return c.json({ error: "not_found" }, 404);
    const token = randomToken(32);
    await db.run("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [
      u.id, await sha256Hex(token), now() + 24 * 3600,
    ]);
    const base = (env.APP_BASE_URL || new URL(c.req.url).origin).replace(/\/$/, "");
    return c.json({ ok: true, link: `${base}/#/reset?token=${token}` });
  });

  return app;
}
