import { api } from "../api.js";
import { state } from "../state.js";
import { t, tf } from "../i18n.js";
import { esc, icon } from "../utils.js";
import { solveCaptcha } from "../captcha.js";
import type { ScanInfo } from "../../../shared/types.js";

export async function renderScan(app: HTMLElement, pid: string): Promise<void> {
  app.innerHTML = `<div class="card scan-page"><p class="muted">${esc(t("loading"))}</p></div>`;
  const r = await api.get<ScanInfo>(`/api/r/${pid}`);
  if (!r.ok) {
    app.innerHTML = `<div class="card scan-page"><h2>${esc(t("scanTitle"))}</h2><p class="muted">${esc(t("unavailableMsg"))}</p></div>`;
    return;
  }
  const info = r.data;
  const disabled = info.triggerDisabled;
  const reasonMsg = info.disabledReason === "off" ? t("offMsg")
    : info.disabledReason === "no_active" ? t("noActiveMsg")
    : info.disabledReason === "daily_limit" ? t("dailyLimitMsg")
    : info.disabledReason === "cooldown" ? `${t("cooldownMsg")}${info.cooldownUntil ? ` (${Math.max(1, Math.ceil((info.cooldownUntil - Date.now() / 1000) / 60))} min)` : ""}`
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
  if (disabled) return;
  app.querySelector("#go")!.addEventListener("click", async () => {
    const btn = app.querySelector("#go") as HTMLButtonElement;
    const msg = app.querySelector("#msg") as HTMLElement;
    btn.disabled = true;
    msg.textContent = t("loading");
    try {
      const captcha = await solveCaptcha(state.cfg?.captchaSitekey ?? null);
      const res = await api.post<{ remaining?: number }>(`/api/r/${pid}/trigger`, { captcha });
      if (res.ok) {
        const info2 = await api.get<ScanInfo>(`/api/r/${pid}`);
        const cool = info2.ok && info2.data.cooldownUntil
          ? ` (${Math.max(1, Math.ceil((info2.data.cooldownUntil - Date.now() / 1000) / 60))} min)`
          : "";
        msg.textContent = (res.data.remaining !== undefined && res.data.remaining > 0
          ? tf("scanDoneMore", res.data.remaining)
          : t("scanDone")) + cool;
        btn.textContent = "✓";
      } else {
        const code = (res.data as { error?: string }).error ?? "";
        msg.textContent = code === "cooldown" ? t("cooldownMsg")
          : code === "daily_limit" ? t("dailyLimitMsg")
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
