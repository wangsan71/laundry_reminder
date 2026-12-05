import { describe, expect, it } from "vitest";
import { freshDb, insertUser, makeSubKeys, testEnv } from "./helpers.js";
import { base64url, base64urlToBytes, hashPassword, makeSalt, utcDate } from "../src/server/util.js";
import { consume, wouldAllow, blockedUntil, markSliding, slidingBlockedUntil } from "../src/server/services/ratelimit.js";
import { fmtClock } from "../src/web/utils.js";
import { buildExpiredNotification, buildNotification, createReminder, getActiveReminder, hasActiveReminder, listActive, markDone, snooze, history, MIN_INTERVAL_MIN } from "../src/server/services/reminders.js";
import { getSettings, patchSettings } from "../src/server/config.js";
import { runDueReminders } from "../src/server/scheduler.js";
import { zh, en } from "../src/web/i18n.js";
import { extractNextHash, parseScanHash, sanitizeNextHash, shouldOpenQuickForScan } from "../src/web/routing.js";

describe("util", () => {
  it("base64url roundtrip", () => {
    const bytes = new Uint8Array([0, 1, 250, 255, 62]);
    const enc = base64url(bytes);
    expect(enc).not.toMatch(/[+/=]/);
    expect(Array.from(base64urlToBytes(enc))).toEqual(Array.from(bytes));
  });

  it("hashPassword deterministic and salted", async () => {
    const salt = makeSalt();
    const a = await hashPassword("secret123", salt);
    const b = await hashPassword("secret123", salt);
    const c = await hashPassword("secret123", makeSalt());
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("utcDate", () => {
    expect(utcDate(0)).toBe("1970-01-01");
  });
});

describe("ratelimit", () => {
  it("fixed window counting", async () => {
    const db = freshDb();
    expect(await consume(db, "k1", 3600)).toBe(1);
    expect(await consume(db, "k1", 3600)).toBe(2);
    expect(await wouldAllow(db, "k1", 3600, 2)).toBe(false);
    expect(await wouldAllow(db, "k1", 3600, 3)).toBe(true);
    expect(await blockedUntil(db, "k1", 3600, 2)).not.toBeNull();
  });

  it("different keys independent", async () => {
    const db = freshDb();
    await consume(db, "a", 60);
    expect(await consume(db, "b", 60)).toBe(1);
  });

  it("sliding window blocks for the full interval from the mark", async () => {
    const db = freshDb();
    expect(await slidingBlockedUntil(db, "qr-win:x", 300)).toBeNull();
    await markSliding(db, "qr-win:x");
    const until = await slidingBlockedUntil(db, "qr-win:x", 300);
    const left = until! - Math.floor(Date.now() / 1000);
    expect(left).toBeLessThanOrEqual(300);
    expect(left).toBeGreaterThanOrEqual(298);
  });

  it("sliding window expires and keys stay independent", async () => {
    const db = freshDb();
    await markSliding(db, "qr-win:x");
    expect(await slidingBlockedUntil(db, "qr-win:x", 0)).toBeNull(); // zero-length window → already expired
    expect(await slidingBlockedUntil(db, "qr-win:y", 300)).toBeNull();
  });
});

describe("reminders state machine", () => {
  it("once reminder armed at now+minutes", async () => {
    const db = freshDb();
    await insertUser(db);
    const settings = await getSettings(db);
    const r = await createReminder(db, { userId: 1, kind: "once", source: "self", minutes: 45, settings, userLang: "zh-CN" });
    expect(r.status).toBe("armed");
    expect(Math.abs(r.next_fire_at - Math.floor(Date.now() / 1000) - 45 * 60)).toBeLessThanOrEqual(2);
    expect(r.interval_min).toBeNull();
  });

  it("repeat reminder has interval and deadline", async () => {
    const db = freshDb();
    await insertUser(db);
    const settings = await getSettings(db);
    const r = await createReminder(db, { userId: 1, kind: "repeat", source: "self", minutes: 5, settings, userLang: "zh-CN" });
    expect(r.interval_min).toBe(5);
    expect(r.deadline_at).toBeGreaterThan(r.next_fire_at);
  });

  it("minutes clamped to minimum", async () => {
    const db = freshDb();
    await insertUser(db);
    const settings = await getSettings(db);
    const r = await createReminder(db, { userId: 1, kind: "repeat", source: "self", minutes: 0, settings, userLang: "zh-CN" });
    expect(r.interval_min).toBe(MIN_INTERVAL_MIN);
  });

  it("snooze reschedules ~10 min ahead; done records history", async () => {
    const db = freshDb();
    await insertUser(db);
    const settings = await getSettings(db);
    const r = await createReminder(db, { userId: 1, kind: "once", source: "self", minutes: 45, settings, userLang: "zh-CN" });
    await snooze(db, r);
    const after = await db.get<{ next_fire_at: number; status: string }>("SELECT next_fire_at, status FROM reminders WHERE id = ?", [r.id]);
    const t0 = Math.floor(Date.now() / 1000);
    expect(after?.status).toBe("armed");
    expect(Math.abs(after!.next_fire_at - t0 - 600)).toBeLessThanOrEqual(5); // now+10min, earlier than original 45min
    expect(after!.next_fire_at).toBeLessThan(r.next_fire_at);
    await markDone(db, { ...r, next_fire_at: after!.next_fire_at, status: after!.status as never });
    const items = await history(db, 1);
    expect(items.map((i) => i.type)).toContain("done");
  });

  it("due stays active, rejects snooze, and markDone completes it", async () => {
    const db = freshDb();
    await insertUser(db);
    const firedAt = Math.floor(Date.now() / 1000) - 120;
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','due',NULL,1,?,NULL,?)",
      [firedAt, firedAt],
    );
    expect(await hasActiveReminder(db, 1)).toBe(true); // per-user lock and QR gate still see the event
    expect((await listActive(db, 1)).map((x) => x.id)).toContain(1);
    const active = await getActiveReminder(db, 1);
    expect(active?.status).toBe("due");
    await snooze(db, active!); // grace is non-extendable
    const afterSnooze = await db.get<{ next_fire_at: number }>("SELECT next_fire_at FROM reminders WHERE id = 1");
    expect(afterSnooze?.next_fire_at).toBe(firedAt);
    const evs = await db.all<{ type: string }>("SELECT type FROM reminder_events WHERE reminder_id = 1");
    expect(evs.map((e) => e.type)).not.toContain("snooze");
    await markDone(db, active!);
    expect(await hasActiveReminder(db, 1)).toBe(false);
    const items = await history(db, 1);
    expect(items.map((i) => i.type)).toContain("done");
  });

  it("notification text for zh / en / qr", () => {
    const n = { id: 1, kind: "once" as const, source: "self" as const, fire_count: 2 };
    expect(buildNotification(n, "zh-CN", "https://a").title).toContain("该取衣服");
    expect(buildNotification(n, "en", "https://a").title).toMatch(/Pick up|Laundry/);
    const q = { id: 2, kind: "once" as const, source: "qr" as const, fire_count: 1 };
    expect(buildNotification(q, "zh-CN", "https://a").body).toContain("二维码");
    const e = buildExpiredNotification({ id: 3 }, "zh-CN", "https://a");
    expect(e.title).toContain("逾時");
    expect(e.tag).toBe("laundry-3"); // replaces the fire notification in the tray
    expect(buildExpiredNotification({ id: 3 }, "en", "https://a").title).toMatch(/overdue/i);
  });
});

describe("scheduler", () => {
  it("fires due reminders: once→due (awaiting pickup), repeat→stopped at count cap", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const { p256dh, auth } = await makeSubKeys();
    await db.run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (1,'https://push.invalid/ok',?,?,?)", [p256dh, auth, 1]);
    const past = Math.floor(Date.now() / 1000) - 10;
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','armed',NULL,0,?,NULL,?)",
      [past, past],
    );
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (2,1,'repeat','self','repeating',5,9,?,?,?)",
      [past, past + 3600, past],
    );
    const fetches: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      fetches.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as typeof fetch;
    try {
      await runDueReminders(db, env, "https://app.test");
    } finally {
      globalThis.fetch = orig;
    }
    const r1 = await db.get<{ status: string; next_fire_at: number; fire_count: number }>(
      "SELECT status, next_fire_at, fire_count FROM reminders WHERE id = 1",
    );
    const r2 = await db.get<{ status: string; fire_count: number }>("SELECT status, fire_count FROM reminders WHERE id = 2");
    expect(r1?.status).toBe("due"); // zero no longer completes the event; owner must confirm pickup
    expect(r1?.next_fire_at).toBe(past); // fire time kept: overtime + grace derive from it
    expect(r1?.fire_count).toBe(1);
    expect(r2?.status).toBe("stopped");
    expect(r2?.fire_count).toBe(10);
    expect(fetches.length).toBe(2); // fire pushes only; grace window (30 min) not elapsed
  });

  it("due reminders expire after the grace window, exactly one push", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const { p256dh, auth } = await makeSubKeys();
    await db.run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (1,'https://push.invalid/ok',?,?,?)", [p256dh, auth, 1]);
    const firedAt = Math.floor(Date.now() / 1000) - 30 * 60 - 1; // just past the default 30-min grace
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','due',NULL,1,?,NULL,?)",
      [firedAt, firedAt],
    );
    const fetches: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      fetches.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as typeof fetch;
    try {
      await runDueReminders(db, env, "https://app.test");
      await runDueReminders(db, env, "https://app.test"); // already expired — must not re-push
    } finally {
      globalThis.fetch = orig;
    }
    const r = await db.get<{ status: string; fire_count: number }>("SELECT status, fire_count FROM reminders WHERE id = 1");
    expect(r?.status).toBe("expired");
    expect(r?.fire_count).toBe(1); // expiry does not bump the fire count
    const evs = await db.all<{ type: string }>("SELECT type FROM reminder_events WHERE reminder_id = 1");
    expect(evs.map((e) => e.type)).toContain("expired");
    expect(fetches.length).toBe(1);
  });

  it("due within the grace window stays due and sends nothing", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const { p256dh, auth } = await makeSubKeys();
    await db.run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (1,'https://push.invalid/ok',?,?,?)", [p256dh, auth, 1]);
    const firedAt = Math.floor(Date.now() / 1000) - 120;
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','due',NULL,1,?,NULL,?)",
      [firedAt, firedAt],
    );
    let sendCount = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = (() => { sendCount++; return Promise.resolve(new Response(null, { status: 201 })); }) as typeof fetch;
    try {
      await runDueReminders(db, env, "https://app.test");
      await runDueReminders(db, env, "https://app.test");
    } finally {
      globalThis.fetch = orig;
    }
    const r = await db.get<{ status: string }>("SELECT status FROM reminders WHERE id = 1");
    expect(r?.status).toBe("due");
    expect(sendCount).toBe(0);
  });

  it("shrinking graceMinutes expires due reminders on the next tick", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const firedAt = Math.floor(Date.now() / 1000) - 600; // 10 min overdue
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','due',NULL,1,?,NULL,?)",
      [firedAt, firedAt],
    );
    await runDueReminders(db, env, "https://app.test");
    let r = await db.get<{ status: string }>("SELECT status FROM reminders WHERE id = 1");
    expect(r?.status).toBe("due"); // still inside the default 30-min grace
    await patchSettings(db, { graceMinutes: 5 });
    await runDueReminders(db, env, "https://app.test");
    r = await db.get<{ status: string }>("SELECT status FROM reminders WHERE id = 1");
    expect(r?.status).toBe("expired");
  });

  it("410 from push service deletes the subscription", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const { p256dh, auth } = await makeSubKeys();
    await db.run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (1,'https://push.invalid/gone',?,?,1)", [p256dh, auth]);
    const past = Math.floor(Date.now() / 1000) - 5;
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','armed',NULL,0,?,NULL,?)",
      [past, past],
    );
    const orig = globalThis.fetch;
    globalThis.fetch = (() => Promise.resolve(new Response(null, { status: 410 }))) as typeof fetch;
    try {
      await runDueReminders(db, env, "https://app.test");
    } finally {
      globalThis.fetch = orig;
    }
    const subs = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions");
    expect(subs?.c).toBe(0);
  });

  it("concurrent ticks claim exactly once (optimistic lock)", async () => {
    const db = freshDb();
    const env = await testEnv(db);
    await insertUser(db);
    const past = Math.floor(Date.now() / 1000) - 5;
    await db.run(
      "INSERT INTO reminders (id,user_id,kind,source,status,interval_min,fire_count,next_fire_at,deadline_at,created_at) VALUES (1,1,'once','self','armed',NULL,0,?,NULL,?)",
      [past, past],
    );
    let sendCount = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = (() => { sendCount++; return Promise.resolve(new Response(null, { status: 201 })); }) as typeof fetch;
    try {
      await Promise.all([runDueReminders(db, env, "https://a"), runDueReminders(db, env, "https://a")]);
    } finally {
      globalThis.fetch = orig;
    }
    const r = await db.get<{ fire_count: number }>("SELECT fire_count FROM reminders WHERE id = 1");
    expect(r?.fire_count).toBe(1); // claimed once
    expect(sendCount).toBeLessThanOrEqual(1);
  });
});

describe("settings", () => {
  it("defaults and patch roundtrip", async () => {
    const db = freshDb();
    let s = await getSettings(db);
    expect(s.registerDailyLimit).toBe(200);
    expect(s.registerTotalLimit).toBe(0);
    expect(s.graceMinutes).toBe(30);
    await patchSettings(db, { registerDailyLimit: 0, qrEventLimit: 5, graceMinutes: 15 });
    s = await getSettings(db);
    expect(s.registerDailyLimit).toBe(0);
    expect(s.qrEventLimit).toBe(5);
    expect(s.graceMinutes).toBe(15);
  });
});

describe("i18n", () => {
  it("zh and en keys identical", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });
});

describe("fmtClock", () => {
  it("formats MM:SS with padding and clamps negatives", () => {
    expect(fmtClock(0)).toBe("00:00");
    expect(fmtClock(65)).toBe("01:05");
    expect(fmtClock(300)).toBe("05:00");
    expect(fmtClock(3600)).toBe("60:00");
    expect(fmtClock(-5)).toBe("00:00");
    expect(fmtClock(64.8)).toBe("01:04");
  });
});

describe("web routing helpers", () => {
  it("parseScanHash extracts pid and preview flag", () => {
    expect(parseScanHash("#/scan/abc_123")).toEqual({ pid: "abc_123", preview: false });
    expect(parseScanHash("#/scan/abc-1?preview=1")).toEqual({ pid: "abc-1", preview: true });
    expect(parseScanHash("#/scan/abc?preview=0")).toEqual({ pid: "abc", preview: false });
    expect(parseScanHash("#/home")).toBeNull();
    expect(parseScanHash("#/scan/bad!id")).toBeNull();
  });

  it("shouldOpenQuickForScan only opens quick timer for signed-in owner without preview", () => {
    expect(shouldOpenQuickForScan("pid1", false, "pid1")).toBe(true);
    expect(shouldOpenQuickForScan("pid1", true, "pid1")).toBe(false);
    expect(shouldOpenQuickForScan("pid1", false, "pid2")).toBe(false);
    expect(shouldOpenQuickForScan("pid1", false, null)).toBe(false);
    expect(shouldOpenQuickForScan("pid1", false, undefined)).toBe(false);
  });

  it("sanitizeNextHash and extractNextHash allow safe internal hashes and reject unsafe or auth targets", () => {
    expect(sanitizeNextHash("#/scan/abc")).toBe("#/scan/abc");
    expect(sanitizeNextHash("#/quick")).toBe("#/quick");
    expect(sanitizeNextHash("#/home")).toBe("#/home");
    expect(sanitizeNextHash("https://evil.com")).toBeNull();
    expect(sanitizeNextHash("//evil.com")).toBeNull();
    expect(sanitizeNextHash("#//evil.com")).toBeNull();
    expect(sanitizeNextHash("#/login")).toBeNull();
    expect(sanitizeNextHash("#/login?next=%23%2Fquick")).toBeNull();
    expect(sanitizeNextHash("#/register")).toBeNull();
    expect(sanitizeNextHash("#/reset?token=abc")).toBeNull();
    expect(sanitizeNextHash("#/admin")).toBeNull();
    expect(sanitizeNextHash("")).toBeNull();
    expect(sanitizeNextHash(null)).toBeNull();

    expect(extractNextHash("#/login?next=%23%2Fscan%2Fabc_1")).toBe("#/scan/abc_1");
    expect(extractNextHash("#/login?next=https%3A%2F%2Fevil.com")).toBeNull();
    expect(extractNextHash("#/login")).toBeNull();
  });
});
