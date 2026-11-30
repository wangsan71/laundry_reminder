import { Hono } from "hono";
import type { Env } from "../env.js";
import type { AppDatabase } from "../db/types.js";
import { createSession, createUser, setSessionCookie, destroySession, verifyLogin } from "../auth.js";
import { getSettings } from "../config.js";
import { clientIp, consume } from "../services/ratelimit.js";
import { verifyCaptcha } from "../services/captcha.js";
import { base64urlToBytes, now, sha256Hex } from "../util.js";
import { jsonBody } from "./body.js";

export const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

export function authRoutes(db: AppDatabase, env: Env): Hono {
  const app = new Hono();

  app.post("/register", async (c) => {
    const body = await jsonBody<{
      username?: string; nickname?: string; password?: string; captcha?: string;
    }>(c);
    const username = (body.username ?? "").trim();
    const nickname = (body.nickname ?? "").trim();
    const password = body.password ?? "";
    const ip = clientIp(c);

    if (!USERNAME_RE.test(username)) return c.json({ error: "bad_username" }, 400);
    if (nickname.length < 1 || nickname.length > 24) return c.json({ error: "bad_nickname" }, 400);
    if (password.length < 1 || password.length > 128) return c.json({ error: "bad_password" }, 400);

    if (!(await verifyCaptcha(env, body.captcha, ip))) return c.json({ error: "captcha_failed" }, 400);
    const ipCount = await consume(db, `reg-ip:${ip}`, 86400);
    if (ipCount > 5) return c.json({ error: "rate_limited" }, 429);

    const settings = await getSettings(db);
    const t = now();
    const dayStart = Math.floor(t / 86400) * 86400;
    if (settings.registerTotalLimit > 0) {
      const row = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users", []);
      if ((row?.c ?? 0) >= settings.registerTotalLimit) return c.json({ error: "registration_closed_total" }, 403);
    }
    if (settings.registerDailyLimit > 0) {
      const row = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?", [dayStart]);
      if ((row?.c ?? 0) >= settings.registerDailyLimit) return c.json({ error: "registration_closed_daily" }, 403);
    }

    try {
      const user = await createUser(db, { username, password, nickname });
      const sess = await createSession(db, { userId: user.id });
      setSessionCookie(c, sess.token, false);
      return c.json({ ok: true });
    } catch (e) {
      const msg = String(e);
      if (msg.includes("UNIQUE")) return c.json({ error: "username_taken" }, 409);
      throw e;
    }
  });

  app.post("/login", async (c) => {
    const body = await jsonBody<{ username?: string; password?: string }>(c);
    const username = (body.username ?? "").trim();
    const password = body.password ?? "";
    const ip = clientIp(c);
    const count = await consume(db, `login-ip:${ip}`, 900);
    if (count > 10) return c.json({ error: "rate_limited" }, 429);

    const user = await verifyLogin(db, username, password);
    if (!user || user.status !== "active") return c.json({ error: "bad_credentials" }, 401);
    const sess = await createSession(db, { userId: user.id });
    setSessionCookie(c, sess.token, false);
    return c.json({ ok: true });
  });

  app.post("/logout", async (c) => {
    await destroySession(c, db, false);
    return c.json({ ok: true });
  });

  // Password reset is no longer self-service: an admin issues a single-use
  // link via POST /api/admin/users/:id/reset-link, delivered out of band.
  // The link lands on #/reset and is consumed here.
  app.post("/reset", async (c) => {
    const body = await jsonBody<{ token?: string; password?: string }>(c);
    const password = body.password ?? "";
    if (password.length < 1 || password.length > 128) return c.json({ error: "bad_password" }, 400);
    const token = body.token ?? "";
    if (token.length < 10) return c.json({ error: "bad_token" }, 400);
    const hash = await sha256Hex(token);
    const rec = await db.get<{ user_id: number }>(
      "SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL",
      [hash, now()],
    );
    if (!rec) return c.json({ error: "bad_token" }, 400);
    await db.run("UPDATE password_resets SET used_at = ? WHERE token_hash = ?", [now(), hash]);
    const { updatePassword } = await import("../auth.js");
    await updatePassword(db, rec.user_id, password);
    await db.run("DELETE FROM sessions WHERE user_id = ? AND is_admin = 0", [rec.user_id]); // log out everywhere
    return c.json({ ok: true });
  });

  return app;
}
