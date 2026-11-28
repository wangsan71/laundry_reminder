import type { AppDatabase } from "./db/types.js";

/**
 * Runtime-agnostic environment: Cloudflare Workers passes process-scoped
 * secrets via the env binding, Node loads them from .env. Same key names.
 */
export interface Env {
  DB: AppDatabase;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string; // JWK "d" value (base64url)
  VAPID_SUBJECT: string; // e.g. "mailto:admin@example.com"
  ADMIN_PASSWORD: string;
  APP_BASE_URL?: string; // e.g. https://app.example.com (for reset links)

  CAPTCHA_PROVIDER?: "turnstile" | "hcaptcha" | "none";
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  HCAPTCHA_SITE_KEY?: string;
  HCAPTCHA_SECRET_KEY?: string;

  DIRECTMAIL_ACCESS_KEY_ID?: string;
  DIRECTMAIL_ACCESS_KEY_SECRET?: string;
  DIRECTMAIL_ACCOUNT_NAME?: string; // sender address e.g. noreply@mail.example.com
  DIRECTMAIL_NICKNAME?: string;
  DIRECTMAIL_REGION_ID?: string;

  RUNTIME: "worker" | "node";
}
