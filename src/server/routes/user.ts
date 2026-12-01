import { Hono } from "hono";
import { jsonBody } from "./body.js";
import type { Env } from "../env.js";
import type { AppDatabase } from "../db/types.js";
import { getSessionUser, updatePassword, verifyPasswordForUser, type UserRow } from "../auth.js";
import { getSettings } from "../config.js";
import { clientIp, consume } from "../services/ratelimit.js";
import { now, randomToken } from "../util.js";
import { sendToUser } from "../services/push.js";
import {
  createReminder,
  hasActiveReminder,
  history,
  listActive,
  markDone,
  MIN_INTERVAL_MIN,
  snooze,
  type ReminderRow,
} from "../services/reminders.js";
import type { ActiveReminder, Lang, MeResponse } from "../../../shared/types.js";

function toActive(r: ReminderRow): ActiveReminder {
  return {
    id: r.id, kind: r.kind, source: r.source, status: r.status,
    fireCount: r.fire_count, intervalMin: r.interval_min,
    nextFireAt: r.next_fire_at, deadlineAt: r.deadline_at, createdAt: r.created_at,
  };
}

async function requireUser(c: any, db: AppDatabase): Promise<UserRow | Response> {
  const user = await getSessionUser(c, db);
  if (!user || user.status !== "active") {
    return c.json({ error: "unauthorized" }, 401);
  }
  return user;
}

export function userRoutes(db: AppDatabase, env: Env): Hono {
  const app = new Hono();

  // Only authenticated endpoints are guarded (public/admin routes share the /api prefix).
  const guard = async (c: any, next: () => Promise<void>) => {
    const user = await getSessionUser(c, db);
    if (!user || user.status !== "active") return c.json({ error: "unauthorized" }, 401);
    c.set("user" as never, user as never);
    await next();
  };
  for (const p of ["/me", "/me/*", "/push/*", "/reminders/*", "/history", "/qr/*"]) app.use(p, guard as never);

  const getUser = (c: any): UserRow => c.get("user" as never);

  app.get("/me", (c) => {
    const u = getUser(c);
    const body: MeResponse = {
      username: u.username, nickname: u.nickname,
      lang: u.lang === "en" ? "en" : "zh-CN",
      remindersEnabled: u.reminders_enabled === 1,
      accountStatus: u.status === "disabled" ? "disabled" : "active",
      publicId: u.public_id, subscriptions: 0, createdAt: u.created_at,
      qrIntervalMin: u.qr_interval_min ?? 5,
      qrMessage: u.qr_message ?? "",
    };
    return db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?", [u.id])
      .then((row) => { body.subscriptions = row?.c ?? 0; return c.json(body); });
  });

  app.patch("/me", async (c) => {
    const u = getUser(c);
    const body = await jsonBody<{ nickname?: string; lang?: Lang; remindersEnabled?: boolean; qrIntervalMin?: number; qrMessage?: string }>(c);
    if (body.nickname !== undefined) {
      const n = body.nickname.trim();
      if (n.length < 1 || n.length > 24) return c.json({ error: "bad_nickname" }, 400);
      await db.run("UPDATE users SET nickname = ? WHERE id = ?", [n, u.id]);
    }
    if (body.lang !== undefined) {
      await db.run("UPDATE users SET lang = ? WHERE id = ?", [body.lang === "en" ? "en" : "zh-CN", u.id]);
    }
    if (body.remindersEnabled !== undefined) {
      await db.run("UPDATE users SET reminders_enabled = ? WHERE id = ?", [body.remindersEnabled ? 1 : 0, u.id]);
    }
    if (body.qrIntervalMin !== undefined) {
      const n = Math.round(Number(body.qrIntervalMin));
      if (!Number.isFinite(n) || n < 1 || n > 60) return c.json({ error: "bad_minutes" }, 400);
      await db.run("UPDATE users SET qr_interval_min = ? WHERE id = ?", [n, u.id]);
    }
    if (body.qrMessage !== undefined) {
      const m = body.qrMessage.trim().slice(0, 200);
      await db.run("UPDATE users SET qr_message = ? WHERE id = ?", [m, u.id]);
    }
    return c.json({ ok: true });
  });

  app.post("/me/password", async (c) => {
    const u = getUser(c);
    const body = await jsonBody<{ oldPassword?: string; newPassword?: string }>(c);
    const next = body.newPassword ?? "";
    if (next.length < 1 || next.length > 128) return c.json({ error: "bad_password" }, 400);
    const ip = clientIp(c);
    // Verifies a secret, so treat it like a credential oracle.
    const count = await consume(db, `chpw:${u.id}:${ip}`, 900);
    if (count > 5) return c.json({ error: "rate_limited" }, 429);
    if (!(await verifyPasswordForUser(u, body.oldPassword ?? ""))) {
      return c.json({ error: "wrong_password" }, 401);
    }
    await updatePassword(db, u.id, next);
    await db.run("DELETE FROM sessions WHERE user_id = ? AND is_admin = 0", [u.id]); // log out everywhere
    return c.json({ ok: true });
  });

  // ---- push subscriptions ----
  app.post("/push/subscribe", async (c) => {
    const u = getUser(c);
    const body = await jsonBody<{ endpoint?: string; keys?: { p256dh?: string; auth?: string }; label?: string }>(c);
    if (!body.endpoint?.startsWith("https://") || !body.keys?.p256dh || !body.keys?.auth) {
      return c.json({ error: "bad_subscription" }, 400);
    }
    await db.run(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, label, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`,
      [u.id, body.endpoint, body.keys.p256dh, body.keys.auth, body.label ?? null, now()],
    );
    return c.json({ ok: true });
  });

  app.delete("/push/subscribe", async (c) => {
    const u = getUser(c);
    const body = await jsonBody<{ endpoint?: string }>(c);
    if (!body.endpoint) return c.json({ error: "bad_request" }, 400);
    await db.run("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?", [u.id, body.endpoint]);
    return c.json({ ok: true });
  });

  app.post("/push/test", async (c) => {
    const u = getUser(c);
    const zh = u.lang !== "en";
    const r = await sendToUser(db, env, u.id, {
      title: zh ? "测试通知" : "Test notification",
      body: zh ? "如果你看到这条通知，推播工作正常。" : "If you can see this, push works.",
      url: `${baseUrlOf(c)}/`,
    }, 60);
    return c.json({ ok: r.sent > 0, ...r });
  });

  // ---- reminders ----
  app.post("/reminders", async (c) => {
    const u = getUser(c);
    const body = await jsonBody<{ kind?: "once" | "repeat"; minutes?: number }>(c);
    const kind = body.kind === "repeat" ? "repeat" : "once";
    const minutes = Math.round(Number(body.minutes ?? (kind === "once" ? 45 : 5)));
    if (!Number.isFinite(minutes) || minutes < MIN_INTERVAL_MIN || minutes > 24 * 60) {
      return c.json({ error: "bad_minutes" }, 400);
    }
    const settings = await getSettings(db);
    if (await hasActiveReminder(db, u.id)) return c.json({ error: "active_exists" }, 409);
    const r = await createReminder(db, { userId: u.id, kind, source: "self", minutes, settings, userLang: u.lang === "en" ? "en" : "zh-CN" });
    return c.json({ reminder: toActive(r) });
  });

  app.get("/reminders/active", async (c) => {
    const u = getUser(c);
    return c.json({ reminders: (await listActive(db, u.id)).map(toActive) });
  });

  app.post("/reminders/:id/done", async (c) => {
    const u = getUser(c);
    const r = await db.get<ReminderRow>("SELECT * FROM reminders WHERE id = ? AND user_id = ?", [Number(c.req.param("id")), u.id]);
    if (!r) return c.json({ error: "not_found" }, 404);
    await markDone(db, r);
    return c.json({ ok: true });
  });

  app.post("/reminders/:id/snooze", async (c) => {
    const u = getUser(c);
    const r = await db.get<ReminderRow>("SELECT * FROM reminders WHERE id = ? AND user_id = ?", [Number(c.req.param("id")), u.id]);
    if (!r || (r.status !== "armed" && r.status !== "repeating")) return c.json({ error: "not_found" }, 404);
    await snooze(db, r);
    return c.json({ ok: true });
  });

  app.get("/history", async (c) => {
    const u = getUser(c);
    return c.json({ items: await history(db, u.id) });
  });

  app.post("/qr/refresh", async (c) => {
    const u = getUser(c);
    const pid = randomToken(12);
    await db.run("UPDATE users SET public_id = ? WHERE id = ?", [pid, u.id]);
    return c.json({ ok: true, publicId: pid });
  });

  return app;
}

export function baseUrlOf(c: any): string {
  return new URL(c.req.url).origin;
}
