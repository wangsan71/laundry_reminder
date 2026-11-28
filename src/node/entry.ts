import "dotenv/config";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import BetterSqlite3 from "better-sqlite3";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.js";
import { ensureMigrations, SqliteAdapter } from "../server/db/sqlite.js";
import type { Env } from "../server/env.js";
import { runDueReminders } from "../server/scheduler.js";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, "..", "..");

const DB_PATH = process.env.DB_PATH || join(projectRoot, "data", "app.sqlite");
const PORT = Number(process.env.PORT || 8787);
const SCHEDULER_INTERVAL_MS = Number(process.env.SCHEDULER_INTERVAL_MS || 60_000);

if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY || !process.env.ADMIN_PASSWORD) {
  console.error("Missing required env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, ADMIN_PASSWORD (see docs/DEPLOY-LINUX.md)");
  process.exit(1);
}

mkdirSync(dirname(DB_PATH), { recursive: true });
const sqlite = new BetterSqlite3(DB_PATH);
const migrationFiles = readdirSync(join(projectRoot, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => ({ name: f, sql: readFileSync(join(projectRoot, "migrations", f), "utf8") }));
ensureMigrations(sqlite, migrationFiles);

const db = new SqliteAdapter(sqlite);
const env: Env = {
  DB: db,
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || `mailto:admin@${process.env.HOSTNAME || "localhost"}`,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  APP_BASE_URL: process.env.APP_BASE_URL,
  CAPTCHA_PROVIDER: (process.env.CAPTCHA_PROVIDER as Env["CAPTCHA_PROVIDER"]) || "none",
  TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
  HCAPTCHA_SITE_KEY: process.env.HCAPTCHA_SITE_KEY,
  HCAPTCHA_SECRET_KEY: process.env.HCAPTCHA_SECRET_KEY,
  DIRECTMAIL_ACCESS_KEY_ID: process.env.DIRECTMAIL_ACCESS_KEY_ID,
  DIRECTMAIL_ACCESS_KEY_SECRET: process.env.DIRECTMAIL_ACCESS_KEY_SECRET,
  DIRECTMAIL_ACCOUNT_NAME: process.env.DIRECTMAIL_ACCOUNT_NAME,
  DIRECTMAIL_NICKNAME: process.env.DIRECTMAIL_NICKNAME,
  DIRECTMAIL_REGION_ID: process.env.DIRECTMAIL_REGION_ID,
  RUNTIME: "node",
};

const app = createApp(env);

// Static frontend with SPA fallback.
app.use("*", serveStatic({ root: "./dist/web" }));
app.get("*", (c) => {
  if (c.req.path.startsWith("/api/")) return c.json({ error: "not_found" }, 404);
  return c.html(readFileSync(join(projectRoot, "dist", "web", "index.html"), "utf8"));
});

const origin = (process.env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const tick = () => runDueReminders(db, env, origin).catch((e) => console.error("[scheduler]", e));
tick();
setInterval(tick, SCHEDULER_INTERVAL_MS);

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`laundry-reminder (node) listening on http://localhost:${info.port}`);
});
