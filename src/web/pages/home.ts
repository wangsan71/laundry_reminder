import { api } from "../api.js";
import { state } from "../state.js";
import { t, tf } from "../i18n.js";
import { esc, errorText, fmtRemaining } from "../utils.js";
import type { ActiveReminder } from "../../../shared/types.js";

let timer: number | undefined;

export function disposeHome(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}

export async function renderHome(app: HTMLElement, go: (hash: string) => void): Promise<void> {
  const onceMin = state.cfg?.defaults.onceMin ?? 45;
  const repeatMin = state.cfg?.defaults.repeatMin ?? 5;

  app.innerHTML = `
    <div class="card">
      <h2>${esc(t("countdownCard"))}</h2>
      <p class="muted">${esc(t("countdownDesc"))}</p>
      <div class="chips" id="once-chips"></div>
      <div class="btn-row">
        <input type="number" id="once-custom" min="1" max="1440" placeholder="${esc(t("customMinutes"))}" style="width:130px" />
        <button class="btn" id="once-go">${esc(t("startCountdown"))}</button>
      </div>
    </div>
    <div class="card">
      <h2>${esc(t("repeatCard"))}</h2>
      <p class="muted">${esc(t("repeatDesc"))}</p>
      <div class="chips" id="rep-chips"></div>
      <div class="btn-row">
        <input type="number" id="rep-custom" min="1" max="1440" placeholder="${esc(t("customMinutes"))}" style="width:130px" />
        <button class="btn" id="rep-go">${esc(t("startRepeat"))}</button>
      </div>
      <div class="error-text" id="err"></div>
    </div>
    <div class="card">
      <h2>${esc(t("activeReminders"))}</h2>
      <div id="active"><p class="muted">${esc(t("loading"))}</p></div>
    </div>`;

  const chipsOnce = setupChips(app, "#once-chips", [30, onceMin, 60, 90], onceMin);
  const chipsRep = setupChips(app, "#rep-chips", [5, repeatMin, 10, 15, 30], repeatMin);

  const err = app.querySelector("#err") as HTMLElement;
  app.querySelector("#once-go")!.addEventListener("click", async () => {
    const mins = customOr(app, "#once-custom", chipsOnce.get(), 1, 1440);
    const r = await api.post("/api/reminders", { kind: "once", minutes: mins });
    if (!r.ok) { err.textContent = errorText(r.status, (r.data as { error?: string }).error ?? ""); return; }
    err.textContent = "";
    await refreshActive(app);
  });
  app.querySelector("#rep-go")!.addEventListener("click", async () => {
    const mins = customOr(app, "#rep-custom", chipsRep.get(), 1, 1440);
    const r = await api.post("/api/reminders", { kind: "repeat", minutes: mins });
    if (!r.ok) { err.textContent = errorText(r.status, (r.data as { error?: string }).error ?? ""); return; }
    err.textContent = "";
    await refreshActive(app);
  });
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
  box.innerHTML = values.map((v) => `<button class="chip${v === cur ? " active" : ""}" data-v="${v}">${v} ${esc(t("minuteUnit"))}</button>`).join("");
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
  if (!r.ok || r.data.reminders.length === 0) {
    box.innerHTML = `<p class="muted">${esc(t("noActive"))}</p>`;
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
