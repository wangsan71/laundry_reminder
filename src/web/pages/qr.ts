import QRCode from "qrcode";
import { api } from "../api.js";
import { state } from "../state.js";
import { t } from "../i18n.js";
import { esc } from "../utils.js";

export async function renderQr(app: HTMLElement): Promise<void> {
  const pid = state.me?.publicId ?? "";
  const url = `${location.origin}/#/scan/${pid}`;
  app.innerHTML = `
    <div class="card qr-box">
      <h2>${esc(t("qrTitle"))}</h2>
      <p class="muted">${esc(t("qrDesc"))}</p>
      <div id="qr"></div>
      <p class="muted" style="word-break:break-all">${esc(url)}</p>
      <div class="btn-row" style="justify-content:center">
        <button class="btn ghost" id="copy">${esc(t("copy"))}</button>
        <button class="btn" id="refresh">${esc(t("qrRefresh"))}</button>
      </div>
      <p class="ok-text" id="msg"></p>
    </div>`;
  const canvas = await QRCode.toDataURL(url, { width: 480, margin: 2 }).catch(() => "");
  app.querySelector("#qr")!.innerHTML = canvas ? `<img src="${canvas}" alt="QR" />` : `<p class="muted">${esc(url)}</p>`;
  app.querySelector("#copy")!.addEventListener("click", async () => {
    await navigator.clipboard.writeText(url).catch(() => {});
    (app.querySelector("#msg") as HTMLElement).textContent = t("copied");
  });
  app.querySelector("#refresh")!.addEventListener("click", async () => {
    const r = await api.post<{ publicId: string }>("/api/qr/refresh");
    if (r.ok) {
      state.me = { ...state.me!, publicId: r.data.publicId };
      await renderQr(app);
    }
  });
}
