import { t, tf } from "./i18n.js";

export function fmtRemaining(fireAtSec: number): string {
  const d = fireAtSec - Math.floor(Date.now() / 1000);
  if (d <= 0) return t("timeNow");
  if (d < 3600) return tf("minutesLater", Math.max(1, Math.round(d / 60)));
  return tf("hoursLater", Math.max(1, Math.round(d / 3600)));
}

/** For "due" (awaiting-pickup) reminders: how long ago the countdown hit zero. */
export function fmtOvertime(fireAtSec: number): string {
  return tf("overtimeMinutes", Math.max(0, Math.floor((Math.floor(Date.now() / 1000) - fireAtSec) / 60)));
}

export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function fmtDateTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleString();
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

const ICONS: Record<string, string> = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M21 14v7h-7"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
  washer: '<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M8 6h.01"/><path d="M12 6h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15v3"/><path d="M12 10v8"/><path d="M17 6v12"/>',
};

export function icon(name: string, size = 18): string {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

export function errorText(status: number, code: string): string {
  switch (code) {
    case "rate_limited": return t("rateLimited");
    case "cooldown": return t("cooldownMsg");
    case "event_limit": return t("eventLimitMsg");
    case "reminders_off": return t("offMsg");
    case "no_active": return t("noActiveMsg");
    case "active_exists": return t("activeExists");
    case "not_found": return t("unavailableMsg");
    case "bad_credentials": return t("loginFailed");
    case "username_taken": return t("usernameTaken");
    case "registration_closed_total": return t("regClosedTotal");
    case "registration_closed_daily": return t("regClosedDaily");
    case "captcha_failed": return t("captchaFailed");
    case "bad_username": return t("badUsername");
    case "bad_nickname": return t("badNickname");
    case "wrong_password": return t("wrongPassword");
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
