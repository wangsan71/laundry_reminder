import { Hono } from "hono";
import type { Env } from "../env.js";
import type { AppDatabase } from "../db/types.js";
import { createSession, createUser, setSessionCookie, destroySession, verifyLogin } from "../auth.js";
import { getSettings } from "../config.js";
import { clientIp, consume } from "../services/ratelimit.js";
import { verifyCaptcha } from "../services/captcha.js";
import { base64urlToBytes, now, randomToken, sha256Hex } from "../util.js";
import { jsonBody } from "./body.js";

export const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function authRoutes(db: AppDatabase, env: Env): Hono {
  const app = new Hono();

  app.post("/register", async (c) => {
    const body = await jsonBody<{
      username?: string; nickname?: string; password?: string; email?: string; captcha?: string;
    }>(c);
    const username = (body.username ?? "").trim();
    const nickname = (body.nickname ?? "").trim();
    const password = body.password ?? "";
    const email = (body.email ?? "").trim();
    const ip = clientIp(c);

    if (!USERNAME_RE.test(username)) return c.json({ error: "bad_username" }, 400);
    if (nickname.length < 1 || nickname.length > 24) return c.json({ error: "bad_nickname" }, 400);
    if (password.length < 1 || password.length > 128) return c.json({ error: "bad_password" }, 400);
    if (email && !EMAIL_RE.test(email)) return c.json({ error: "bad_email" }, 400);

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
      const user = await createUser(db, { username, password, nickname, email: email || null });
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

  app.post("/forgot", async (c) => {
    const body = await jsonBody<{ username?: string; captcha?: string }>(c);
    const ip = clientIp(c);
    const count = await consume(db, `forgot-ip:${ip}`, 3600);
    if (count > 5) return c.json({ error: "rate_limited" }, 429);
    if (!(await verifyCaptcha(env, body.captcha, ip))) return c.json({ error: "captcha_failed" }, 400);

    const user = await db.get<{ id: number; email: string | null; lang: string }>(
      "SELECT id, email, lang FROM users WHERE username = ?",
      [(body.username ?? "").trim()],
    );
    // Always report success to avoid account enumeration.
    if (user?.email) {
      const token = randomToken(32);
      const hash = await sha256Hex(token);
      await db.run("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [
        user.id, hash, now() + 30 * 60,
      ]);
      const link = `${(env.APP_BASE_URL || "").replace(/\/$/, "")}/#/reset?token=${token}`;
      const zh = user.lang !== "en";
      const subject = zh ? "取衣提醒：重置密码" : "Laundry Reminder: reset your password";
      const html = zh
        ? `<p>你在「取衣提醒」请求了重置密码。请在 30 分钟内打开以下链接：</p><p><a href="${link}">${link}</a></p><p>如果这不是你的操作，请忽略本邮件。</p>`
        : `<p>A password reset was requested on Laundry Reminder. This link expires in 30 minutes:</p><p><a href="${link}">${link}</a></p><p>If this wasn't you, ignore this email.</p>`;
      const { sendResetEmail } = await import("../services/email.js");
      await sendResetEmail(env, user.email, subject, html);
    }
    return c.json({ ok: true });
  });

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
