import { api } from "../api.js";
import { getLang, setLang, t, tf } from "../i18n.js";
import { state } from "../state.js";
import { esc, errorText, fmtOvertime, fmtRemaining, icon } from "../utils.js";
import type { ActiveReminder } from "../../../shared/types.js";

let timer: number | undefined;

export function disposeQuick(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}

export async function renderQuick(
  app: HTMLElement,
  go: (hash: string) => void,
  onRerender: () => void,
): Promise<void> {
  disposeQuick();
  const me = state.me!;
  const onceMin = state.cfg?.defaults.onceMin ?? 45;

  const pushBanner =
    me.subscriptions === 0
      ? `<div class="banner info">${esc(t("pushNotReady"))} <button class="btn small" id="quick-go-settings">${esc(t("goSettings"))}</button></div>`
      : "";

  app.innerHTML = `
    ${pushBanner}
    <div class="card quick-page">
      <div id="quick-body"><p class="muted">${esc(t("loading"))}</p></div>
    </div>
    <div class="quick-footer">
      <a href="#/home">${esc(t("goFullHome"))}</a>
      <a href="#/scan/${encodeURIComponent(me.publicId)}?preview=1">${esc(t("previewScanPage"))}</a>
      <button class="lang-toggle" id="quick-lang">${getLang() === "zh-CN" ? "EN" : "中"}</button>
    </div>`;

  app.querySelector("#quick-go-settings")?.addEventListener("click", () => go("#/settings"));
  app.querySelector("#quick-lang")?.addEventListener("click", async () => {
    const next = getLang() === "zh-CN" ? "en" : "zh-CN";
    setLang(next);
    if (state.me) {
      await api.patch("/api/me", { lang: next });
      state.me.lang = next;
    }
    onRerender();
  });

  await loadAndRender(app, onceMin);
}

async function loadAndRender(app: HTMLElement, onceMin: number): Promise<void> {
  const r = await api.get<{ reminders: ActiveReminder[] }>("/api/reminders/active");
  const body = app.querySelector("#quick-body") as HTMLElement | null;
  if (!body || !body.isConnected) return;

  if (!r.ok) {
    disposeQuick();
    renderSetup(body, app, onceMin, errorText(r.status, (r.data as { error?: string }).error ?? ""));
    return;
  }

  if (r.data.reminders.length > 0) {
    renderActive(body, app, r.data.reminders, onceMin);
  } else {
    disposeQuick();
    renderSetup(body, app, onceMin);
  }
}

function renderActive(
  body: HTMLElement,
  app: HTMLElement,
  reminders: ActiveReminder[],
  onceMin: number,
): void {
  body.innerHTML = `
    <h2>${icon("bell")}${esc(t("quickActiveTitle"))}</h2>
    <div class="quick-active-list">
      ${reminders.map((m) => {
        const due = m.status === "due";
        const kind = due
          ? t("awaitingPickup")
          : m.kind === "once"
            ? t("onceFired")
            : `${t("repeatCard")} · ${tf("repeatFired", m.fireCount + 1)}`;
        const sub = due
          ? esc(fmtOvertime(m.nextFireAt))
          : `${esc(t("nextFireIn"))} ${esc(fmtRemaining(m.nextFireAt))}${m.source === "qr" ? " · " + esc(t("sourceQr")) : ""}`;
        return `
          <div class="reminder-item${due ? " due" : ""}">
            <div class="info">
              <div class="title">${esc(kind)}</div>
              <div class="sub">${sub}</div>
            </div>
          </div>
          <div class="quick-actions">
            <button class="btn ok big" data-act="done" data-id="${m.id}">${esc(t("markDone"))}</button>
            ${m.kind === "once" && !due ? `<button class="btn ghost big" data-act="snooze" data-id="${m.id}">${esc(t("snooze"))}</button>` : ""}
          </div>`;
      }).join("")}
    </div>
    <div class="error-text" id="quick-err"></div>`;

  const btns = [...body.querySelectorAll<HTMLButtonElement>("[data-act]")];
  for (const btn of btns) {
    btn.addEventListener("click", async () => {
      for (const b of btns) b.disabled = true;
      const err = body.querySelector("#quick-err") as HTMLElement;
      err.textContent = "";
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      const res = await api.post(`/api/reminders/${id}/${act}`);
      if (!res.ok) {
        err.textContent = errorText(res.status, (res.data as { error?: string }).error ?? "");
        for (const b of btns) b.disabled = false;
        return;
      }
      await loadAndRender(app, onceMin);
    });
  }

  disposeQuick();
  timer = window.setInterval(() => void loadAndRender(app, onceMin), 30_000);
}

function renderSetup(
  body: HTMLElement,
  app: HTMLElement,
  onceMin: number,
  initialErr = "",
): void {
  const presets = [...new Set([30, onceMin, 60, 90])];
  let selectedMin = onceMin;

  body.innerHTML = `
    <h2>${icon("clock")}${esc(t("quickTitle"))}</h2>
    <p class="muted">${esc(t("quickSub"))}</p>
    <div class="chips" id="quick-chips">
      ${presets.map((v) => `<button class="chip${v === selectedMin ? " active" : ""}" data-v="${v}">${v} ${esc(t("minuteUnit"))}</button>`).join("")}
    </div>
    <input type="number" id="quick-custom" min="1" max="1440" placeholder="${esc(t("customMinutes"))}" />
    <button class="btn big" id="quick-start">${esc(t("startCountdown"))}</button>
    <div class="error-text" id="quick-err">${initialErr ? esc(initialErr) : ""}</div>`;

  const chipsBox = body.querySelector("#quick-chips") as HTMLElement;
  const customInput = body.querySelector("#quick-custom") as HTMLInputElement;
  const startBtn = body.querySelector("#quick-start") as HTMLButtonElement;
  const err = body.querySelector("#quick-err") as HTMLElement;

  chipsBox.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
    if (!chip) return;
    selectedMin = Number(chip.dataset.v);
    customInput.value = "";
    for (const c of chipsBox.querySelectorAll(".chip")) c.classList.toggle("active", c === chip);
  });

  customInput.addEventListener("input", () => {
    const hasVal = customInput.value.trim().length > 0;
    for (const c of chipsBox.querySelectorAll(".chip")) {
      c.classList.toggle("active", !hasVal && Number((c as HTMLButtonElement).dataset.v) === selectedMin);
    }
  });

  startBtn.addEventListener("click", async () => {
    startBtn.disabled = true;
    err.textContent = "";
    const raw = customInput.value.trim();
    const parsed = raw ? Number(raw) : selectedMin;
    const minutes = Math.min(1440, Math.max(1, Math.round(parsed || selectedMin || 1)));
    try {
      const r = await api.post("/api/reminders", { kind: "once", minutes });
      if (!r.ok) {
        const code = (r.data as { error?: string }).error ?? "";
        if (code === "active_exists") {
          await loadAndRender(app, onceMin);
          return;
        }
        err.textContent = errorText(r.status, code);
        startBtn.disabled = false;
        return;
      }
      await loadAndRender(app, onceMin);
    } catch {
      startBtn.disabled = false;
    }
  });
}
