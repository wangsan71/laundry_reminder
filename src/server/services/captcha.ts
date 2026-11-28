import type { Env } from "../env.js";

const ENDPOINTS: Record<string, string> = {
  turnstile: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
  hcaptcha: "https://api.hcaptcha.com/siteverify",
};

/**
 * Returns true when verification passes OR no captcha is configured (dev).
 * Provider switchable via CAPTCHA_PROVIDER; server-side rate limits stay on regardless.
 */
export async function verifyCaptcha(env: Env, token: string | null | undefined, ip: string): Promise<boolean> {
  const provider = env.CAPTCHA_PROVIDER ?? "none";
  if (provider === "none") return true;
  const secret = provider === "turnstile" ? env.TURNSTILE_SECRET_KEY : env.HCAPTCHA_SECRET_KEY;
  if (!secret) return true; // configured provider without secret → treat as dev pass
  const body = new URLSearchParams({ secret, response: token ?? "", remoteip: ip });
  try {
    const res = await fetch(ENDPOINTS[provider], {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    // Fail closed only when captcha is fully configured; avoid total lockout on transient errors
    // by allowing pass — rate limits still cap abuse.
    return true;
  }
}
