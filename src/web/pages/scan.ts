import { api } from "../api.js";
import { state } from "../state.js";
import { t, tf } from "../i18n.js";
import { esc, fmtClock, icon } from "../utils.js";
import { solveCaptcha } from "../captcha.js";
import type { ScanInfo } from "../../../shared/types.js";

let timer: number | undefined;

export function disposeScan(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}

function secondsUntil(untilSec: number): number {
  return untilSec - Math.floor(Date.now() / 1000);
}

/** Local 1s countdown off one server-fetched deadline; no polling. */
function startCountdown(untilSec: number, onTick: (text: string) => void, onDone: () => void): void {
  disposeScan();
  const tick = () => {
    const left = secondsUntil(untilSec);
    if (left <= 0) {
      disposeScan();
      onDone();
      return;
    }
    onTick(fmtClock(left));
  };
  tick();
  timer = window.setInterval(tick, 1000);
}

export async function renderScan(app: HTMLElement, pid: string, opts?: { preview?: boolean }): Promise<void> {
  disposeScan();
  app.innerHTML = `<div class="card scan-page"><p class="muted">${esc(t("loading"))}</p></div>`;
  const r = await api.get<ScanInfo>(`/api/r/${pid}`);
  if (!r.ok) {
    app.innerHTML = `<div class="card scan-page"><h2>${esc(t("scanTitle"))}</h2><p class="muted">${esc(t("unavailableMsg"))}</p></div>`;
    return;
  }
  const info = r.data;
  const disabled = info.triggerDisabled;
  const inCooldown = info.disabledReason === "cooldown" && info.cooldownUntil !== null;
  const reasonMsg = info.disabledReason === "off" ? t("offMsg")
    : info.disabledReason === "no_active" ? t("noActiveMsg")
    : info.disabledReason === "event_limit" ? t("eventLimitMsg")
    : inCooldown ? tf("cooldownRemain", fmtClock(secondsUntil(info.cooldownUntil!)))
    : info.disabledReason === "cooldown" ? t("cooldownMsg")
    : info.disabledReason === "unavailable" ? t("unavailableMsg")
    : null;
  app.innerHTML = `
    <div class="card scan-page">
      <span class="avatar big">${esc(info.nickname.slice(0, 1).toUpperCase())}</span>
      <h2>${icon("bell")}${esc(t("scanTitle"))}</h2>
      <div class="nickname">${esc(info.nickname)}</div>
      <button class="btn big" id="go" ${disabled ? "disabled" : ""}>${esc(tf("scanBtn", info.nickname))}</button>
      <p class="muted" id="msg">${reasonMsg ? esc(reasonMsg) : ""}</p>
    </div>`;
  // Message board: only while a reminder event is active and a note exists.
  if (info.hasActive && info.message) {
    app.insertAdjacentHTML("beforeend", `
      <div class="card message-board">
        <h2>${icon("bell")}${esc(t("messageBoard"))}</h2>
        <p class="muted">${esc(t("scanMessageTitle"))} · ${esc(info.nickname)}</p>
        <blockquote>${esc(info.message)}</blockquote>
      </div>`);
  }
  if (opts?.preview) {
    app.insertAdjacentHTML("beforeend", `
      <p class="muted scan-promo"><a href="#/quick">${esc(t("backToQuick"))}</a></p>`);
  } else if (!state.me) {
    // Acquisition: scanners are potential users — link them to sign-up, plus owner login shortcut.
    const origin = window.location.origin;
    const nextUrl = `#/login?next=${encodeURIComponent(`#/scan/${pid}`)}`;
    app.insertAdjacentHTML("beforeend", `
      <p class="muted scan-promo">${esc(t("scanPromoPre"))}<a href="${origin}/#/register">${esc(t("scanPromoLink"))}</a>${esc(t("scanPromoPost"))}</p>
      <p class="muted scan-promo scan-owner-login">${esc(t("scanOwnerPre"))}<a href="${nextUrl}">${esc(t("scanOwnerLink"))}</a></p>`);
  }
  if (disabled) {
    if (inCooldown) {
      const msg = app.querySelector("#msg") as HTMLElement;
      startCountdown(info.cooldownUntil!,
        (text) => { msg.textContent = tf("cooldownRemain", text); },
        () => {
          msg.textContent = "";
          (app.querySelector("#go") as HTMLButtonElement).disabled = false;
        });
    }
    return;
  }
  app.querySelector("#go")!.addEventListener("click", async () => {
    const btn = app.querySelector("#go") as HTMLButtonElement;
    const msg = app.querySelector("#msg") as HTMLElement;
    btn.disabled = true;
    msg.textContent = t("loading");
    try {
      const captcha = await solveCaptcha(state.cfg?.captchaSitekey ?? null);
      const res = await api.post<{ remaining?: number }>(`/api/r/${pid}/trigger`, { captcha });
      if (res.ok) {
        const remaining = res.data.remaining;
        msg.textContent = (remaining !== undefined && remaining > 0
          ? tf("scanDoneMore", remaining)
          : t("scanDone"));
        const info2 = await api.get<ScanInfo>(`/api/r/${pid}`);
        if (remaining !== undefined && remaining > 0 && info2.ok && info2.data.cooldownUntil) {
          const until = info2.data.cooldownUntil;
          startCountdown(until,
            (text) => { btn.textContent = tf("scanCooldownBtn", text); },
            () => {
              btn.textContent = tf("scanBtn", info.nickname);
              btn.disabled = false;
              msg.textContent = "";
            });
        } else {
          btn.textContent = "✓";
        }
      } else {
        const code = (res.data as { error?: string }).error ?? "";
        msg.textContent = code === "cooldown" ? t("cooldownMsg")
          : code === "event_limit" ? t("eventLimitMsg")
          : code === "reminders_off" ? t("offMsg")
          : code === "no_active" ? t("noActiveMsg")
          : code === "rate_limited" ? t("rateLimited")
          : t("captchaFailed");
        if (code !== "captcha_failed") btn.disabled = true;
        else btn.disabled = false;
      }
    } catch {
      btn.disabled = false;
      msg.textContent = t("captchaFailed");
    }
  });
}
