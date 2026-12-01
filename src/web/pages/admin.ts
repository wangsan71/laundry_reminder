import { api } from "../api.js";
import { t } from "../i18n.js";
import { esc, errorText } from "../utils.js";
import { solveCaptcha } from "../captcha.js";
import { state } from "../state.js";
import type { Settings } from "../../server/config.js";

interface StatsResp {
  users: { total: number; todayNew: number; trend: { d: string; c: number }[] };
  reminders: { active: Record<string, number>; todayCreated: { self: number; qr: number } };
  push: { sent: number; failed: number; cleaned: number; subscriptions: number };
  quota: { apiRequests: number | null; note: string };
  settings: Settings;
}

interface UsersResp {
  users: { id: number; username: string; nickname: string; email: string | null; status: string; created_at: number; subscriptions: number }[];
  total: number;
  page: number;
}

let adminSession = false;

export async function renderAdmin(app: HTMLElement): Promise<void> {
  const probe = await api.get<StatsResp>("/api/admin/stats");
  if (!probe.ok) {
    adminSession = false;
    renderAdminLogin(app, () => {
      adminSession = true;
      void renderAdminTabs(app, null);
    });
    return;
  }
  adminSession = true;
  void renderAdminTabs(app, probe);
}

function renderAdminLogin(app: HTMLElement, onOk: () => void): void {
  app.innerHTML = `
    <div class="card">
      <h2>${esc(t("adminLogin"))}</h2>
      <form id="f">
        <input name="password" type="password" autocomplete="current-password" />
        <div class="error-text" id="err"></div>
        <button class="btn big" type="submit">${esc(t("login"))}</button>
      </form>
    </div>`;
  (app.querySelector("#f") as HTMLFormElement).addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = (new FormData(e.target as HTMLFormElement).get("password") ?? "") as string;
    const captcha = await solveCaptcha(state.cfg?.captchaSitekey ?? null).catch(() => "");
    const r = await api.post("/api/admin/login", { password: pw, captcha });
    if (r.ok) onOk();
    else (app.querySelector("#err") as HTMLElement).textContent = t("adminWrong");
  });
}

async function renderAdminTabs(app: HTMLElement, _first: { ok: boolean; data: StatsResp } | null): Promise<void> {
  app.innerHTML = `
    <div class="admin-shell">
      <nav class="tabs admin-nav" aria-label="admin">
        <button data-tab="dash" class="active">${esc(t("adminDash"))}</button>
        <button data-tab="users">${esc(t("adminUsers"))}</button>
        <button data-tab="params">${esc(t("adminSettings"))}</button>
        <button data-tab="out" class="nav-out">${esc(t("logout"))}</button>
      </nav>
      <div id="body" class="admin-body"></div>
    </div>`;
  const body = app.querySelector("#body") as HTMLElement;
  app.querySelector(".tabs")!.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.dataset.tab === "out") {
      await api.post("/api/admin/logout");
      location.hash = "#/";
      return;
    }
    for (const x of app.querySelectorAll(".tabs button")) x.classList.toggle("active", x === b);
    if (b.dataset.tab === "dash") await tabDash(body);
    if (b.dataset.tab === "users") await tabUsers(body, 1, "");
    if (b.dataset.tab === "params") await tabParams(body);
  });
  await tabDash(body);
}

async function tabDash(body: HTMLElement): Promise<void> {
  const r = await api.get<StatsResp>("/api/admin/stats");
  if (!r.ok) return;
  const s = r.data;
  body.innerHTML = `
    <div class="card">
      <div class="stat-grid">
        <div class="stat"><div class="num">${s.users.total}</div><div class="lbl">${esc(t("totalUsers"))}</div></div>
        <div class="stat"><div class="num">${s.users.todayNew}/${s.settings.registerDailyLimit === 0 ? "∞" : s.settings.registerDailyLimit}</div><div class="lbl">${esc(t("todayNew"))}</div></div>
        <div class="stat"><div class="num">${(s.reminders.active.armed ?? 0) + (s.reminders.active.repeating ?? 0) + (s.reminders.active.due ?? 0)}</div><div class="lbl">${esc(t("activeCount"))}</div></div>
        <div class="stat"><div class="num">${s.push.sent}/${s.push.failed}</div><div class="lbl">${esc(t("pushToday"))}</div></div>
        <div class="stat"><div class="num">${s.push.subscriptions}</div><div class="lbl">${esc(t("subsToday"))}</div></div>
        <div class="stat"><div class="num">${s.quota.apiRequests ?? "—"}</div><div class="lbl">${esc(t("apiToday"))}</div></div>
      </div>
      <p class="muted">${esc(s.quota.note === "cf-dashboard" ? t("quotaNote") : "")}</p>
    </div>
    <div class="card">
      <h3>${esc(t("trend7"))}</h3>
      ${s.users.trend.map((x) => `<div class="history-item"><span>${esc(x.d)}</span><span>${x.c}</span></div>`).join("") || `<p class="muted">—</p>`}
    </div>
    <div class="card">
      <h3>${esc(t("pushToday"))}</h3>
      <div class="history-item"><span>${esc(t("histCreated"))} ${esc(t("sourceSelf"))}</span><span>${s.reminders.todayCreated.self}</span></div>
      <div class="history-item"><span>${esc(t("histCreated"))} ${esc(t("sourceQr"))}</span><span>${s.reminders.todayCreated.qr}</span></div>
      <div class="history-item"><span>${esc(t("pushFired"))}</span><span>${s.push.sent}</span></div>
      <div class="history-item"><span>${esc(t("del"))} ✓</span><span>${s.push.cleaned}</span></div>
    </div>`;
}

async function tabUsers(body: HTMLElement, page: number, q: string): Promise<void> {
  const r = await api.get<UsersResp>(`/api/admin/users?page=${page}&q=${encodeURIComponent(q)}`);
  if (!r.ok) return;
  const d = r.data;
  body.innerHTML = `
    <div class="card">
      <form id="sf"><input id="q" placeholder="${esc(t("usersSearch"))}" value="${esc(q)}" /></form>
      <table class="admin">
        <tr><th>${esc(t("username"))}</th><th>${esc(t("nickname"))}</th><th>${esc(t("colEmail"))}</th><th>🔔</th><th>●</th><th></th></tr>
        ${d.users.map((u) => `
          <tr>
            <td>${esc(u.username)}</td>
            <td>${esc(u.nickname)}</td>
            <td class="muted">${esc(u.email ?? "—")}</td>
            <td>${u.subscriptions}</td>
            <td>${u.status === "active" ? "✓" : "✕"}</td>
            <td class="btn-row">
              <button class="btn small ghost" data-act="${u.status === "active" ? "disable" : "enable"}" data-id="${u.id}">${esc(t(u.status === "active" ? "disable" : "enable"))}</button>
              <button class="btn small ghost" data-act="setpw" data-id="${u.id}">${esc(t("setPassword"))}</button>
              <button class="btn small ghost" data-act="link" data-id="${u.id}">${esc(t("makeResetLink"))}</button>
              <button class="btn small ghost" data-act="qr" data-id="${u.id}">${esc(t("resetQr"))}</button>
              <button class="btn small danger" data-act="del" data-id="${u.id}">${esc(t("del"))}</button>
            </td>
          </tr>`).join("")}
      </table>
      <div class="btn-row" style="margin-top:10px">
        ${page > 1 ? `<button class="btn small ghost" data-page="${page - 1}">←</button>` : ""}
        ${d.total > page * 25 ? `<button class="btn small ghost" data-page="${page + 1}">→</button>` : ""}
        <span class="muted">${d.total}</span>
      </div>
    </div>`;
  (body.querySelector("#sf") as HTMLFormElement).addEventListener("submit", (e) => {
    e.preventDefault();
    void tabUsers(body, 1, (body.querySelector("#q") as HTMLInputElement).value.trim());
  });
  body.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-page]");
    if (!b) return;
    if (b.dataset.page) { void tabUsers(body, Number(b.dataset.page), q); return; }
    const id = Number(b.dataset.id);
    const act = b.dataset.act;
    if (act === "del" && !confirm(t("confirmDel"))) return;
    if (act === "setpw") {
      const pw = prompt(t("setPasswordPrompt"));
      if (pw === null) return;
      const r = await api.post(`/api/admin/users/${id}/set-password`, { password: pw });
      if (!r.ok) alert(errorText(r.status, (r.data as { error?: string }).error ?? ""));
      else alert(t("passwordSet"));
    }
    if (act === "link") {
      const r = await api.post<{ link?: string }>(`/api/admin/users/${id}/reset-link`);
      const link = r.ok ? (r.data as { link?: string }).link ?? "" : "";
      if (link) prompt(t("resetLinkCopy"), link); // prompt() keeps it selectable without clipboard permissions
      else alert(errorText(r.status, (r.data as { error?: string }).error ?? ""));
    }
    if (act === "disable") await api.post(`/api/admin/users/${id}/disable`);
    if (act === "enable") await api.post(`/api/admin/users/${id}/enable`);
    if (act === "qr") await api.post(`/api/admin/users/${id}/reset-qr`);
    if (act === "del") await api.post(`/api/admin/users/${id}/delete`);
    void tabUsers(body, page, q);
  });
}

async function tabParams(body: HTMLElement): Promise<void> {
  const r = await api.get<Settings>("/api/admin/settings");
  if (!r.ok) return;
  const s = r.data;
  const field = (key: keyof Settings, label: string, min = 0) =>
    `<label>${esc(label)}</label><input type="number" min="${min}" data-k="${key}" value="${s[key]}" />`;
  body.innerHTML = `
    <div class="card">
      ${field("registerDailyLimit", t("paramDaily"))}
      ${field("registerTotalLimit", t("paramTotal"))}
      ${field("qrEventLimit", t("paramQrEventMax"))}
      ${field("repeatMaxCount", t("paramRepeatMax"))}
      ${field("repeatMaxMinutes", t("paramRepeatDeadline"))}
      ${field("graceMinutes", t("paramGrace"), 1)}
      <div class="ok-text" id="ok"></div>
      <button class="btn" id="save" style="margin-top:12px">${esc(t("saveParams"))}</button>
    </div>`;
  body.querySelector("#save")!.addEventListener("click", async () => {
    const patch: Record<string, number> = {};
    for (const el of body.querySelectorAll<HTMLInputElement>("input[data-k]")) {
      patch[el.dataset.k!] = Math.max(0, Math.round(Number(el.value) || 0));
    }
    const res = await api.patch("/api/admin/settings", patch);
    if (res.ok) (body.querySelector("#ok") as HTMLElement).textContent = t("paramsSaved");
  });
}
