import { api } from "../api.js";
import { state } from "../state.js";
import { getLang, setLang, t } from "../i18n.js";
import { esc, errorText, icon } from "../utils.js";
import { disablePush, enablePush, getState } from "../push.js";
import type { Lang } from "../../../shared/types.js";

export async function renderSettings(app: HTMLElement, rerender: () => void): Promise<void> {
  const me = state.me!;
  const ps = await getState();
  app.innerHTML = `
    <div class="card">
      <h2>${icon("sliders")}${esc(t("navSettings"))}</h2>
      <div class="switch-row">
        <span>${esc(t("allowQr"))}</span>
        <label class="switch"><input type="checkbox" id="allow" ${me.remindersEnabled ? "checked" : ""} /><span class="slider"></span></label>
      </div>
      <div class="error-text" id="err"></div>
    </div>
    <div class="card">
      <h3>${esc(t("login"))} — ${esc(t("appName"))}</h3>
      <p class="muted" id="pushstate"></p>
      <div class="btn-row" id="pushbtns" style="display:none">
        <button class="btn" id="enable">${esc(t("enableNotif"))}</button>
        <button class="btn ghost" id="test">${esc(t("testPush"))}</button>
      </div>
      <p class="muted" id="pushmsg"></p>
    </div>
    <div class="card">
      <div class="profile-head">
        <span class="avatar">${esc(me.nickname.slice(0, 1).toUpperCase())}</span>
        <div>
          <div class="title">${esc(me.nickname)}</div>
          <div class="muted">@${esc(me.username)}</div>
        </div>
      </div>
      <h3>${esc(t("profile"))}</h3>
      <input id="nick" value="${esc(me.nickname)}" maxlength="24" />
      <input id="email" style="margin-top:10px" type="email" placeholder="${esc(t("emailOptional"))}" value="${esc(me.email ?? "")}" />
      <label>${esc(t("langLabel"))}</label>
      <select id="lang">
        <option value="zh-CN" ${getLang() === "zh-CN" ? "selected" : ""}>简体中文</option>
        <option value="en" ${getLang() === "en" ? "selected" : ""}>English</option>
      </select>
      <div class="error-text" id="perr"></div>
      <button class="btn" id="save" style="margin-top:12px">${esc(t("save"))}</button>
    </div>`;

  const pushstate = app.querySelector("#pushstate") as HTMLElement;
  const pushbtns = app.querySelector("#pushbtns") as HTMLElement;
  const pushmsg = app.querySelector("#pushmsg") as HTMLElement;

  if (!ps.supported) {
    pushstate.textContent = t("pushUnsupported");
  } else if (ps.subscribed && me.subscriptions > 0) {
    pushstate.textContent = `✓ ${me.subscriptions}`;
    pushbtns.style.display = "flex";
  } else if (!ps.standalone) {
    pushstate.textContent = t("needInstall");
  } else {
    pushstate.textContent = ps.permission === "denied" ? t("notifDenied") : t("notifWaiting");
    pushbtns.style.display = "flex";
  }

  app.querySelector("#enable")!.addEventListener("click", async () => {
    pushmsg.textContent = t("loading");
    if (!state.cfg) return;
    const r = await enablePush(state.cfg);
    pushmsg.textContent = r === "ok" ? t("pushOk")
      : r === "denied" ? t("notifDenied")
      : r === "unsupported" ? t("pushUnsupported")
      : t("pushNone");
    if (r === "ok") rerender();
  });
  app.querySelector("#test")!.addEventListener("click", async () => {
    const r = await api.post<{ sent?: number }>("/api/push/test");
    pushmsg.textContent = r.ok && (r.data as { sent?: number }).sent ? t("pushOk") : t("pushNone");
  });

  app.querySelector("#allow")!.addEventListener("change", async (e) => {
    const on = (e.target as HTMLInputElement).checked;
    const r = await api.patch("/api/me", { remindersEnabled: on });
    if (r.ok && state.me) state.me.remindersEnabled = on;
    else (app.querySelector("#err") as HTMLElement).textContent = t("rateLimited");
  });

  app.querySelector("#save")!.addEventListener("click", async () => {
    const err = app.querySelector("#perr") as HTMLElement;
    err.textContent = "";
    const nickname = (app.querySelector("#nick") as HTMLInputElement).value.trim();
    const email = (app.querySelector("#email") as HTMLInputElement).value.trim();
    const lang = (app.querySelector("#lang") as HTMLSelectElement).value as Lang;
    const r = await api.patch("/api/me", { nickname, email, lang });
    if (!r.ok) {
      err.textContent = errorText(r.status, (r.data as { error?: string }).error ?? "bad_email");
      return;
    }
    setLang(lang);
    (err as HTMLElement).textContent = t("saved");
    (err as HTMLElement).style.color = "var(--ok)";
  });
}
