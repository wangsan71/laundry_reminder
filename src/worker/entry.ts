import { createApp } from "../server/app.js";
import { D1Adapter, type D1Like } from "../server/db/d1.js";
import type { Env } from "../server/env.js";
import { runDueReminders } from "../server/scheduler.js";
import type { Hono } from "hono";

interface WorkerBindings {
  DB: D1Like;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  ADMIN_PASSWORD: string;
  APP_BASE_URL?: string;
  CAPTCHA_PROVIDER?: Env["CAPTCHA_PROVIDER"];
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  HCAPTCHA_SITE_KEY?: string;
  HCAPTCHA_SECRET_KEY?: string;
  DIRECTMAIL_ACCESS_KEY_ID?: string;
  DIRECTMAIL_ACCESS_KEY_SECRET?: string;
  DIRECTMAIL_ACCOUNT_NAME?: string;
  DIRECTMAIL_NICKNAME?: string;
  DIRECTMAIL_REGION_ID?: string;
}

let cached: { app: Hono; env: Env } | null = null;

interface ExecutionLike {
  waitUntil(promise: Promise<unknown>): void;
}

function get(env: WorkerBindings): { app: Hono; env: Env } {
  if (!cached) {
    const serverEnv: Env = { ...(env as unknown as Env), DB: new D1Adapter(env.DB), RUNTIME: "worker" };
    cached = { app: createApp(serverEnv), env: serverEnv };
  }
  return cached;
}

export default {
  fetch(req: Request, env: WorkerBindings, ctx: ExecutionLike): Response | Promise<Response> {
    return get(env).app.fetch(req, env, ctx as never);
  },

  async scheduled(_event: unknown, env: WorkerBindings, _ctx: unknown): Promise<void> {
    const { env: serverEnv } = get(env);
    const origin = (env.APP_BASE_URL || "").replace(/\/$/, "");
    await runDueReminders(serverEnv.DB, serverEnv, origin || "https://app.invalid");
  },
};
