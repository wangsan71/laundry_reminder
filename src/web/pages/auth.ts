import { api } from "../api.js";
import { state } from "../state.js";
import { t } from "../i18n.js";
import { esc, errorText, icon, strengthOf } from "../utils.js";
import { solveCaptcha } from "../captcha.js";

export const renderLogin = form("login", false);
export const renderRegister = form("register", true);

function form(mode: "login" | "register", withExtra: boolean) {
  return async (app: HTMLElement, go: (hash: string) => void): Promise<void> => {
    app.innerHTML = `
      <div class="auth-brand">
        <span class="logo">${icon("washer", 34)}</span>
        <h1>${esc(t("appName"))}</h1>
        <p class="muted">${esc(t("slogan"))}</p>
      </div>
      <div class="card">
        <h2>${esc(mode === "login" ? t("login") : t("register"))}</h2>
        <form id="f">
          <label>${esc(t("username"))}</label>
          <input name="username" type="text" autocomplete="username" required />
          ${withExtra ? `
          <label>${esc(t("nickname"))}</label>
          <input name="nickname" type="text" required />
          <label>${esc(t("emailOptional"))}</label>
          <input name="email" type="email" autocomplete="email" />
          ` : ""}
          <label>${esc(t("password"))}</label>
          <input name="password" type="password" autocomplete="${mode === "login" ? "current-password" : "new-password"}" required />
          ${withExtra ? `<div class="strength"><div></div></div><div class="muted" id="str"></div>` : ""}
          <div class="error-text" id="err"></div>
          <button class="btn big" type="submit">${esc(mode === "login" ? t("login") : t("register"))}</button>
        </form>
        <p style="margin-top:14px">
          ${withExtra
            ? `<a href="#/login">${esc(t("haveAccount"))}</a>`
            : `<a href="#/register">${esc(t("noAccount"))}</a> · <a href="#/forgot">${esc(t("forgotPassword"))}</a>`}
        </p>
      </div>`;
    const pw = app.querySelector('input[name="password"]') as HTMLInputElement;
    if (withExtra) {
      const bar = app.querySelector(".strength > div") as HTMLElement;
      const lbl = app.querySelector("#str") as HTMLElement;
      pw.addEventListener("input", () => {
        const s = strengthOf(pw.value);
        bar.style.width = `${s.pct}%`;
        bar.style.background = s.color;
        lbl.textContent = s.label;
      });
    }
    (app.querySelector("#f") as HTMLFormElement).addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = (e.target as HTMLFormElement).querySelector('button[type="submit"]') as HTMLButtonElement;
      submitBtn.disabled = true;
      const fd = new FormData(e.target as HTMLFormElement);
      const err = app.querySelector("#err") as HTMLElement;
      err.textContent = "";
      try {
        const captcha = withExtra ? await solveCaptcha(state.cfg?.captchaSitekey ?? null) : "";
        const body = Object.fromEntries(fd.entries());
        const r = mode === "login"
          ? await api.post("/api/auth/login", { username: body.username, password: body.password })
          : await api.post("/api/auth/register", body);
        if (!r.ok) {
          const code = (r.data as { error?: string }).error ?? "";
          err.textContent = errorText(r.status, code);
          return;
        }
        await loadMe(go);
      } catch (ex) {
        err.textContent = String(ex).includes("cancel") ? "" : t("captchaFailed");
      } finally {
        submitBtn.disabled = false;
      }
    });
  };
}

async function loadMe(go: (hash: string) => void): Promise<void> {
  const r = await api.get("/api/me");
  if (r.ok) {
    state.me = r.data as never;
    go("#/home");
  }
}

export async function renderForgot(app: HTMLElement, go: (hash: string) => void): Promise<void> {
  app.innerHTML = `
    <div class="card">
      <h2>${esc(t("forgotPassword"))}</h2>
      <form id="f">
        <label>${esc(t("username"))}</label>
        <input name="username" required />
        <div class="error-text" id="err"></div>
        <button class="btn big" type="submit">${esc(t("sendResetLink"))}</button>
      </form>
      <p class="ok-text" id="ok" style="display:none">${esc(t("resetLinkSent"))}</p>
    </div>`;
  (app.querySelector("#f") as HTMLFormElement).addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const captcha = await solveCaptcha(state.cfg?.captchaSitekey ?? null).catch(() => "");
    const r = await api.post("/api/auth/forgot", { username: fd.get("username"), captcha });
    (app.querySelector("#ok") as HTMLElement).style.display = r.ok ? "block" : "none";
    if (!r.ok) (app.querySelector("#err") as HTMLElement).textContent = errorText(r.status, (r.data as { error?: string }).error ?? "");
  });
  void go;
}

export async function renderReset(app: HTMLElement, go: (hash: string) => void, token: string): Promise<void> {
  app.innerHTML = `
    <div class="card">
      <h2>${esc(t("resetPassword"))}</h2>
      <form id="f">
        <label>${esc(t("newPassword"))}</label>
        <input name="password" type="password" autocomplete="new-password" required />
        <div class="error-text" id="err"></div>
        <button class="btn big" type="submit">${esc(t("doReset"))}</button>
      </form>
    </div>`;
  (app.querySelector("#f") as HTMLFormElement).addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const r = await api.post("/api/auth/reset", { token, password: fd.get("password") });
    if (r.ok) {
      state.me = null;
      go("#/login");
      alert(t("resetDone"));
    } else {
      (app.querySelector("#err") as HTMLElement).textContent = errorText(r.status, (r.data as { error?: string }).error ?? "bad_token");
    }
  });
}
