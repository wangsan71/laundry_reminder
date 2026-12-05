import { api, type ServerConfig } from "./api.js";
import { getLang, setLang, t } from "./i18n.js";
import { state } from "./state.js";
import { esc } from "./utils.js";
import { disposeHome, renderHome } from "./pages/home.js";
import { disposeQuick, renderQuick } from "./pages/quick.js";
import { renderQr } from "./pages/qr.js";
import { disposeScan, renderScan } from "./pages/scan.js";
import { extractNextHash, parseScanHash, shouldOpenQuickForScan } from "./routing.js";
import { renderHistory } from "./pages/history.js";
import { renderSettings } from "./pages/settings.js";
import { renderAdmin } from "./pages/admin.js";
import { renderLogin, renderRegister, renderReset } from "./pages/auth.js";
import { enablePush, getState, isStandalone } from "./push.js";

const app = document.getElementById("app")!;

function go(hash: string): void {
  location.hash = hash;
}

function header(): string {
  const cur = location.hash || "#/";
  const links = state.me
    ? [
        ["#/home", t("navHome")],
        ["#/qr", t("navQr")],
        ["#/history", t("navHistory")],
        ["#/settings", t("navSettings")],
      ]
    : [];
  return `
    <header class="app">
      <span class="brand">${esc(t("appName"))}</span>
      <nav>
        ${links.map(([h, l]) => `<a href="${h}"${cur === h || (h === "#/home" && (cur === "#/" || cur.startsWith("#/reminder"))) ? ' class="active" aria-current="page"' : ""}>${esc(l)}</a>`).join("")}
        ${state.me ? `<a href="#" id="logout">${esc(t("logout"))}</a>` : `<a href="#/login">${esc(t("login"))}</a>`}
        <button class="lang-toggle" id="langbtn">${getLang() === "zh-CN" ? "EN" : "中"}</button>
      </nav>
    </header>`;
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && "ontouchend" in document);
}

async function route(): Promise<void> {
  disposeHome();
  disposeQuick();
  disposeScan();
  const hash = location.hash || "#/";
  app.classList.toggle("admin-wide", hash === "#/admin");
  const m = (p: RegExp) => hash.match(p);

  if (hash === "#/admin") {
    app.innerHTML = header() + '<div id="page"></div>';
    wireHeader();
    await renderAdmin(app);
    return;
  }

  const scan = parseScanHash(hash);
  if (scan) {
    if (shouldOpenQuickForScan(scan.pid, scan.preview, state.me?.publicId)) {
      history.replaceState(null, "", "#/quick");
      await renderQuick(app, go, () => void route());
      return;
    }
    app.innerHTML = `<div class="card"><p class="muted">${esc(t("loading"))}</p></div>`;
    await renderScan(app, scan.pid, { preview: scan.preview });
    return;
  }

  if (hash === "#/quick") {
    if (!state.me) {
      go(`#/login?next=${encodeURIComponent("#/quick")}`);
      return;
    }
    await renderQuick(app, go, () => void route());
    return;
  }

  if (!state.me && hash !== "#/" && !m(/^#\/(login|register|reset)(?:\?|$)/)) {
    go("#/login");
    return;
  }
  if (state.me && m(/^#\/(login|register)(?:\?|$)/)) {
    go(extractNextHash(hash) ?? "#/home");
    return;
  }

  let page = "";
  if (hash === "#/" || hash === "#/home") {
    if (!state.me) { go("#/login"); return; }
    page = "home";
  } else if (m(/^#\/login(?:\?|$)/)) page = "login";
  else if (m(/^#\/register(?:\?|$)/)) page = "register";
  else if (m(/^#\/reset/)) page = "reset";
  else if (hash === "#/qr") page = "qr";
  else if (hash === "#/history") page = "history";
  else if (hash === "#/settings") page = "settings";
  else page = state.me ? "home" : "login";

  const banner =
    state.me && !isStandalone() && isIOS() && Notification?.permission !== "denied"
      ? `<div class="banner">${esc(t("needInstall"))}</div>`
      : "";
  app.innerHTML = header() + banner + '<div id="page"></div>';
  wireHeader();
  const el = app.querySelector("#page") as HTMLElement;

  switch (page) {
    case "login": await renderLogin(el, go, extractNextHash(hash)); break;
    case "register": await renderRegister(el, go, extractNextHash(hash)); break;
    case "reset": {
      const token = new URLSearchParams(hash.split("?")[1] ?? "").get("token") ?? "";
      await renderReset(el, go, token);
      break;
    }
    case "qr": await renderQr(el); break;
    case "history": await renderHistory(el); break;
    case "settings": await renderSettings(el, () => void route()); break;
    default: await renderHome(el, go);
  }
}

function wireHeader(): void {
  app.querySelector("#logout")?.addEventListener("click", async (e) => {
    e.preventDefault();
    await api.post("/api/auth/logout");
    state.me = null;
    go("#/login");
    await route();
  });
  app.querySelector("#langbtn")?.addEventListener("click", async () => {
    const next = getLang() === "zh-CN" ? "en" : "zh-CN";
    setLang(next);
    if (state.me) await api.patch("/api/me", { lang: next });
    await route();
  });
}

async function boot(): Promise<void> {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  const cfg = await api.get<ServerConfig>("/api/config");
  if (cfg.ok) state.cfg = cfg.data;
  const me = await api.get("/api/me");
  if (me.ok) {
    state.me = me.data as typeof state.me;
    const ps = await getState();
    if (ps.supported && ps.standalone && ps.permission === "granted" && !ps.subscribed && state.cfg) {
      await enablePush(state.cfg).catch(() => {});
    }
  } else {
    state.me = null;
  }
  setLang(state.me?.lang ?? getLang());
  window.addEventListener("hashchange", () => void route());
  await route();
}

// iOS Safari ignores user-scalable=no for pinch; block it via gesture events.
// Multi-finger touchmove is cancelled so trackpad/browser pinch cannot scale the page.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (e) => e.preventDefault());
}
document.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false }
);

void boot();
