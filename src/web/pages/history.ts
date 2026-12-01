import { api } from "../api.js";
import { t } from "../i18n.js";
import { esc, fmtDateTime, icon } from "../utils.js";
import type { HistoryItem } from "../../../shared/types.js";

const TYPE_KEY: Record<string, "histCreated" | "histFired" | "histDone" | "histSnooze" | "histStopped" | "histExpired"> = {
  created: "histCreated",
  fired: "histFired",
  done: "histDone",
  snooze: "histSnooze",
  stopped: "histStopped",
  expired: "histExpired",
};

const TYPE_COLOR: Record<string, string> = {
  created: "var(--muted)",
  fired: "var(--primary)",
  done: "var(--ok)",
  snooze: "var(--granite)",
  stopped: "var(--danger)",
  expired: "var(--danger)",
};

export async function renderHistory(app: HTMLElement): Promise<void> {
  app.innerHTML = `<div class="card"><h2>${icon("history")}${esc(t("navHistory"))}</h2><p class="muted">${esc(t("loading"))}</p></div>`;
  const r = await api.get<{ items: HistoryItem[] }>("/api/history");
  if (!r.ok) return;
  const items = r.data.items;
  app.innerHTML = `
    <div class="card">
      <h2>${icon("history")}${esc(t("navHistory"))}</h2>
      ${items.length === 0
        ? `<div class="empty-state">${icon("history", 40)}<p>${esc(t("historyEmpty"))}</p></div>`
        : items.map((h) => `
          <div class="history-item">
            <span><span class="dot" style="background:${TYPE_COLOR[h.type] ?? "var(--muted)"}"></span>${esc(t(TYPE_KEY[h.type] ?? "histFired"))} · ${esc(h.source === "qr" ? t("sourceQr") : t("sourceSelf"))}</span>
            <span class="muted">${esc(fmtDateTime(h.at))}</span>
          </div>`).join("")}
    </div>`;
}
