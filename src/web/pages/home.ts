import { api } from "../api.js";
import { state } from "../state.js";
import { t, tf } from "../i18n.js";
import { esc, errorText, fmtRemaining, icon } from "../utils.js";
import { downloadQrPng } from "./qr.js";
import { getState } from "../push.js";
import type { ActiveReminder } from "../../../shared/types.js";

let timer: number | undefined;

export function disposeHome(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}

export async function renderHome(app: HTMLElement, go: (hash: string) => void): Promise<void> {
  const onceMin = state.cfg?.defaults.onceMin ?? 45;
  const me = state.me!;
  const repeatMin = me.qrIntervalMin ?? 5;

  app.innerHTML = `
    <div class="page-hero">
      <h1>${esc(tf("greeting", me.nickname))}</h1>
      <p class="muted">${esc(t("heroSub"))}</p>
    </div>
    <div class="card">
      <h2>${icon("clock")}${esc(t("countdownCard"))}</h2>
      <p class="muted">${esc(t("countdownDesc"))}</p>
      <div class="chips" id="once-chips"></div>
      <div class="btn-row">
        <input type="number" id="once-custom" min="1" max="1440" placeholder="${esc(t("customMinutes"))}" style="width:130px" />
        <button class="btn" id="once-go">${esc(t("startCountdown"))}</button>
      </div>
    </div>
    <div class="card">
      <h2>${icon("qr")}${esc(t("qrModeTitle"))}</h2>
      <p class="muted">${esc(t("qrModeDesc"))}</p>
      <h3>${esc(t("intervalLabel"))}</h3>
      <div class="chips" id="rep-chips"></div>
      <input type="number" id="rep-custom" min="1" max="1440" placeholder="${esc(t("customMinutes"))}" style="width:130px" />
      <label for="qr-message">${esc(t("messageLabel"))}</label>
      <textarea id="qr-message" maxlength="200" rows="2" placeholder="${esc(t("messagePlaceholder"))}">${esc(me.qrMessage ?? "")}</textarea>
      <label for="qr-event-limit">${esc(t("qrEventLimitLabel"))}</label>
      <div class="btn-row">
        <input type="number" id="qr-event-limit" min="1" max="${state.cfg?.qrEventMax ?? 3}" value="${me.qrEventLimit ?? 3}" style="width:110px" />
        <span class="muted">${esc(tf("qrEventMaxHint", state.cfg?.qrEventMax ?? 3))}</span>
      </div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" id="qrmode-save">${esc(t("saveQrMode"))}</button>
      </div>
      <div class="error-text" id="err"></div>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>${icon("bell")}${esc(t("activeReminders"))}</h2>
        <button class="btn ghost small" id="dl-qr">${icon("download", 14)}${esc(t("downloadQr"))}</button>
      </div>
      <div id="active"><p class="muted">${esc(t("loading"))}</p></div>
    </div>`;

  const chipsOnce = setupChips(app, "#once-chips", [30, onceMin, 60, 90], onceMin);
  const chipsRep = setupChips(app, "#rep-chips", [5, repeatMin, 10, 15, 30], repeatMin);

  // Nudge to Settings when push isn't live yet.
  const ps = await getState();
  const hero = app.querySelector(".page-hero") as HTMLElement;
  if (!ps.supported) {
    hero.insertAdjacentHTML("afterend", `<div class="banner">${esc(t("pushUnsupported"))}</div>`);
  } else if (!ps.subscribed || ps.permission !== "granted") {
    hero.insertAdjacentHTML("afterend", `<div class="banner info">${esc(t("pushNotReady"))} <button class="btn small" id="go-settings">${esc(t("goSettings"))}</button></div>`);
    app.querySelector("#go-settings")!.addEventListener("click", () => go("#/settings"));
  }

  const err = app.querySelector("#err") as HTMLElement;
  const onceBtn = app.querySelector("#once-go") as HTMLButtonElement;
  onceBtn.addEventListener("click", async () => {
    onceBtn.disabled = true;
    try {
      const mins = customOr(app, "#once-custom", chipsOnce.get(), 1, 1440);
      const r = await api.post("/api/reminders", { kind: "once", minutes: mins });
      if (!r.ok) { err.textContent = errorText(r.status, (r.data as { error?: string }).error ?? ""); return; }
      err.style.color = ps.subscribed ? "" : "var(--cyan)";
      err.textContent = ps.subscribed ? "" : t("createdNoPush");
      await refreshActive(app);
    } finally {
      onceBtn.disabled = app.querySelector("#active .reminder-item") !== null;
    }
  });

  app.querySelector("#qrmode-save")!.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    try {
      const mins = customOr(app, "#rep-custom", chipsRep.get(), 1, 1440);
      const message = (app.querySelector("#qr-message") as HTMLTextAreaElement).value;
      const eventLimit = Math.round(Number((app.querySelector("#qr-event-limit") as HTMLInputElement).value) || 3);
      const r = await api.patch("/api/me", { qrIntervalMin: mins, qrMessage: message, qrEventLimit: eventLimit });
      if (!r.ok) { err.textContent = errorText(r.status, (r.data as { error?: string }).error ?? ""); return; }
      if (state.me) { state.me.qrIntervalMin = mins; state.me.qrMessage = message.trim().slice(0, 200); state.me.qrEventLimit = eventLimit; }
      err.textContent = t("saved");
      err.style.color = "var(--cyan)";
    } finally {
      btn.disabled = false;
    }
  });

  app.querySelector("#dl-qr")!.addEventListener("click", () => void downloadQrPng(me.publicId));

  app.addEventListener("click", async (e) => {
    const el = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-act]");
    if (!el) return;
    const id = Number(el.dataset.id);
    if (el.dataset.act === "done") await api.post(`/api/reminders/${id}/done`);
    if (el.dataset.act === "snooze") await api.post(`/api/reminders/${id}/snooze`);
    await refreshActive(app);
  });

  await refreshActive(app);
  timer = window.setInterval(() => void refreshActive(app), 30_000);
  void go;
}

function customOr(app: HTMLElement, sel: string, chipVal: number, min: number, max: number): number {
  const raw = (app.querySelector(sel) as HTMLInputElement).value.trim();
  const v = raw ? Number(raw) : chipVal;
  return Math.min(max, Math.max(min, Math.round(v || chipVal || min)));
}

function setupChips(app: HTMLElement, sel: string, values: number[], def: number): { get: () => number } {
  const box = app.querySelector(sel) as HTMLElement;
  let cur = def;
  box.innerHTML = [...new Set(values)].map((v) => `<button class="chip${v === cur ? " active" : ""}" data-v="${v}">${v} ${esc(t("minuteUnit"))}</button>`).join("");
  box.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
    if (!b) return;
    cur = Number(b.dataset.v);
    for (const c of box.querySelectorAll(".chip")) c.classList.toggle("active", c === b);
  });
  return { get: () => cur };
}

async function refreshActive(app: HTMLElement): Promise<void> {
  const r = await api.get<{ reminders: ActiveReminder[] }>("/api/reminders/active");
  const box = app.querySelector("#active");
  if (!box) return;
  // At most one active reminder: lock the countdown starter while one runs.
  const onceBtn = app.querySelector("#once-go") as HTMLButtonElement | null;
  const busy = r.ok && r.data.reminders.length > 0;
  if (onceBtn) onceBtn.disabled = busy;
  if (!r.ok || r.data.reminders.length === 0) {
    box.innerHTML = `<div class="empty-state">${icon("washer", 40)}<p>${esc(t("noActive"))}</p></div>`;
    return;
  }
  box.innerHTML = r.data.reminders.map((m) => {
    const kind = m.kind === "once"
      ? t("onceFired")
      : `${t("repeatCard")} · ${tf("repeatFired", m.fireCount + 1)}`;
    return `
      <div class="reminder-item">
        <div class="info">
          <div class="title">${esc(kind)}</div>
          <div class="sub">${esc(t("nextFireIn"))} ${esc(fmtRemaining(m.nextFireAt))}${m.source === "qr" ? " · " + esc(t("sourceQr")) : ""}</div>
        </div>
        <div class="btn-row">
          <button class="btn ok small" data-act="done" data-id="${m.id}">${esc(t("markDone"))}</button>
          ${m.kind === "once" ? `<button class="btn ghost small" data-act="snooze" data-id="${m.id}">${esc(t("snooze"))}</button>` : ""}
        </div>
      </div>`;
  }).join("");
}
