import QRCode from "qrcode";
import { api } from "../api.js";
import { state } from "../state.js";
import { t } from "../i18n.js";
import { esc, icon } from "../utils.js";

/** Render a print-size PNG and trigger a browser download. */
export async function downloadQrPng(pid: string): Promise<void> {
  const url = `${location.origin}/#/scan/${pid}`;
  const data = await QRCode.toDataURL(url, { width: 1024, margin: 2 });
  const a = document.createElement("a");
  a.href = data;
  a.download = `laundry-qr-${pid}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function renderQr(app: HTMLElement): Promise<void> {
  const pid = state.me?.publicId ?? "";
  const url = `${location.origin}/#/scan/${pid}`;
  app.innerHTML = `
    <div class="card qr-box">
      <h2>${icon("qr")}${esc(t("qrTitle"))}</h2>
      <p class="muted">${esc(t("qrDesc"))}</p>
      <div class="steps">
        <div class="step"><b>1</b>${esc(t("qrStep1"))}<br /><span>${esc(t("qrStep1d"))}</span></div>
        <div class="step"><b>2</b>${esc(t("qrStep2"))}<br /><span>${esc(t("qrStep2d"))}</span></div>
        <div class="step"><b>3</b>${esc(t("qrStep3"))}<br /><span>${esc(t("qrStep3d"))}</span></div>
      </div>
      <div id="qr"></div>
      <p class="muted" style="word-break:break-all">${esc(url)}</p>
      <div class="btn-row" style="justify-content:center">
        <button class="btn ghost" id="copy">${esc(t("copy"))}</button>
        <button class="btn ghost" id="dl">${esc(t("downloadQr"))}</button>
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
  app.querySelector("#dl")!.addEventListener("click", () => void downloadQrPng(pid));
  app.querySelector("#refresh")!.addEventListener("click", async () => {
    const r = await api.post<{ publicId: string }>("/api/qr/refresh");
    if (r.ok) {
      state.me = { ...state.me!, publicId: r.data.publicId };
      await renderQr(app);
    }
  });
}
