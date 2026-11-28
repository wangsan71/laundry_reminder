import { t, tf } from "./i18n.js";

export function fmtRemaining(fireAtSec: number): string {
  const d = fireAtSec - Math.floor(Date.now() / 1000);
  if (d <= 0) return t("timeNow");
  if (d < 3600) return tf("minutesLater", Math.max(1, Math.round(d / 60)));
  return tf("hoursLater", Math.max(1, Math.round(d / 3600)));
}

export function fmtDateTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString();
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

export function errorText(status: number, code: string): string {
  switch (code) {
    case "rate_limited": return t("rateLimited");
    case "cooldown": return t("cooldownMsg");
    case "daily_limit": return t("dailyLimitMsg");
    case "reminders_off": return t("offMsg");
    case "not_found": return t("unavailableMsg");
    case "bad_credentials": return t("loginFailed");
    case "username_taken": return t("usernameTaken");
    case "registration_closed_total": return t("regClosedTotal");
    case "registration_closed_daily": return t("regClosedDaily");
    case "captcha_failed": return t("captchaFailed");
    case "bad_username": return t("badUsername");
    case "bad_nickname": return t("badNickname");
    case "bad_email": return t("badEmail");
    case "unauthorized": return t("login");
    default: return `error: ${code}`;
  }
}

export function strengthOf(pw: string): { pct: number; color: string; label: string } {
  let score = 0;
  if (pw.length >= 6) score++;
  if (pw.length >= 10) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length < 4) score = 0;
  const levels = [
    { pct: 10, color: "#d9534f", label: t("pwWeak") },
    { pct: 10, color: "#d9534f", label: t("pwWeak") },
    { pct: 40, color: "#e0a03c", label: t("pwFair") },
    { pct: 70, color: "#4aa3df", label: t("pwGood") },
    { pct: 88, color: "#2e9e5b", label: t("pwStrong") },
    { pct: 100, color: "#2e9e5b", label: t("pwStrong") },
  ];
  return levels[score];
}
