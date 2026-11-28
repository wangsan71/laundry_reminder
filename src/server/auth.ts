import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Context } from "hono";
import type { AppDatabase } from "./db/types.js";
import { hashPassword, makeSalt, now, randomToken, safeEqual, sha256Hex } from "./util.js";

export interface UserRow {
  id: number;
  username: string;
  pw_hash: string;
  salt: string;
  email: string | null;
  nickname: string;
  public_id: string;
  reminders_enabled: number;
  status: string;
  lang: string;
  created_at: number;
  qr_interval_min: number;
  qr_message: string;
  qr_event_limit: number;
}

const USER_SESSION_DAYS = 30;
const ADMIN_SESSION_HOURS = 12;

export async function createUser(
  db: AppDatabase,
  input: { username: string; password: string; nickname: string; email: string | null },
): Promise<UserRow> {
  const salt = makeSalt();
  const pwHash = await hashPassword(input.password, salt);
  const t = now();
  const publicId = randomToken(12); // ~144 bits, URL-safe
  await db.run(
    "INSERT INTO users (username, pw_hash, salt, email, nickname, public_id, reminders_enabled, status, lang, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'zh-CN', ?)",
    [input.username, pwHash, salt, input.email, input.nickname, publicId, t],
  );
  const row = await db.get<UserRow>("SELECT * FROM users WHERE username = ?", [input.username]);
  if (!row) throw new Error("user creation failed");
  return row;
}

export async function verifyLogin(db: AppDatabase, username: string, password: string): Promise<UserRow | null> {
  const row = await db.get<UserRow>("SELECT * FROM users WHERE username = ?", [username]);
  if (!row) {
    await hashPassword(password, makeSalt()); // burn same CPU as real verify
    return null;
  }
  const candidate = await hashPassword(password, row.salt);
  return (await safeEqual(candidate, row.pw_hash)) ? row : null;
}

export async function verifyPasswordForUser(row: UserRow, password: string): Promise<boolean> {
  const candidate = await hashPassword(password, row.salt);
  return safeEqual(candidate, row.pw_hash);
}

export async function updatePassword(db: AppDatabase, userId: number, password: string): Promise<void> {
  const salt = makeSalt();
  const pwHash = await hashPassword(password, salt);
  await db.run("UPDATE users SET pw_hash = ?, salt = ? WHERE id = ?", [pwHash, salt, userId]);
}

export interface SessionInput {
  userId?: number;
  admin?: boolean;
}

export async function createSession(db: AppDatabase, input: SessionInput): Promise<{ token: string }> {
  const token = randomToken(32);
  const hash = await sha256Hex(token);
  const t = now();
  const expires = t + (input.admin ? ADMIN_SESSION_HOURS * 3600 : USER_SESSION_DAYS * 86400);
  await db.run(
    "INSERT INTO sessions (token_hash, user_id, is_admin, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    [hash, input.userId ?? null, input.admin ? 1 : 0, expires, t],
  );
  return { token };
}

function sessionCookieName(admin: boolean): string {
  return admin ? "admin_sid" : "sid";
}

export function setSessionCookie(c: Context, token: string, admin: boolean): void {
  setCookie(c, sessionCookieName(admin), token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: admin ? ADMIN_SESSION_HOURS * 3600 : USER_SESSION_DAYS * 86400,
  });
}

export function clearSessionCookie(c: Context, admin: boolean): void {
  deleteCookie(c, sessionCookieName(admin), { path: "/" });
}

async function readSession<T extends { user_id: number | null }>(c: Context, db: AppDatabase, admin: boolean): Promise<T | undefined> {
  const token = getCookie(c, sessionCookieName(admin));
  if (!token) return undefined;
  const hash = await sha256Hex(token);
  const row = await db.get<T & { expires_at: number }>(
    admin
      ? "SELECT * FROM sessions WHERE token_hash = ? AND is_admin = 1 AND expires_at > ?"
      : "SELECT * FROM sessions WHERE token_hash = ? AND is_admin = 0 AND expires_at > ?",
    [hash, now()],
  );
  return row;
}

export async function getSessionUser(c: Context, db: AppDatabase): Promise<UserRow | null> {
  const sess = await readSession<{ user_id: number | null }>(c, db, false);
  if (!sess || sess.user_id == null) return null;
  const user = await db.get<UserRow>("SELECT * FROM users WHERE id = ?", [sess.user_id]);
  return user ?? null;
}

export async function isAdminSession(c: Context, db: AppDatabase): Promise<boolean> {
  const sess = await readSession<{ user_id: number | null }>(c, db, true);
  return sess !== undefined;
}

export async function checkAdminPassword(env: { ADMIN_PASSWORD: string }, password: string): Promise<boolean> {
  return safeEqual(env.ADMIN_PASSWORD, password);
}

export async function destroySession(c: Context, db: AppDatabase, admin: boolean): Promise<void> {
  const token = getCookie(c, sessionCookieName(admin));
  if (token) {
    const hash = await sha256Hex(token);
    await db.run("DELETE FROM sessions WHERE token_hash = ?", [hash]);
  }
  clearSessionCookie(c, admin);
}
