import BetterSqlite3 from "better-sqlite3";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureMigrations, SqliteAdapter } from "../src/server/db/sqlite.js";
import type { Env } from "../src/server/env.js";

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "migrations");

export function freshDb(): SqliteAdapter {
  const sqlite = new BetterSqlite3(":memory:");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ name: f, sql: readFileSync(join(migrationsDir, f), "utf8") }));
  ensureMigrations(sqlite, files);
  return new SqliteAdapter(sqlite);
}

export async function testEnv(db: SqliteAdapter): Promise<Env> {  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const b64 = (buf: ArrayBuffer) => {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (const x of bytes) bin += String.fromCharCode(x);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  return {
    DB: db,
    VAPID_PUBLIC_KEY: b64(raw),
    VAPID_PRIVATE_KEY: jwk.d ?? "",
    VAPID_SUBJECT: "mailto:tests@example.com",
    ADMIN_PASSWORD: "admin123",
    CAPTCHA_PROVIDER: "none",
    RUNTIME: "node",
  };
}

export async function insertUser(db: SqliteAdapter, id = 1, lang = "zh-CN"): Promise<void> {
  await db.run(
    "INSERT INTO users (id, username, pw_hash, salt, nickname, public_id, reminders_enabled, status, lang, created_at) VALUES (?, ?, 'h', 's', '測試', ?, 1, 'active', ?, ?)",
    [id, `user${id}`, `pid${id}${Math.random().toString(36).slice(2, 8)}`, lang, Math.floor(Date.now() / 1000)],
  );
}

/** Valid on-curve p256dh material for the aes128gcm encoder (ECDSA-generated point is fine to import as ECDH public). */
export async function makeSubKeys(): Promise<{ p256dh: string; auth: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const bytes = new Uint8Array(raw);
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  let ab = "";
  for (const x of authBytes) ab += String.fromCharCode(x);
  return { p256dh: b64, auth: btoa(ab).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") };
}
