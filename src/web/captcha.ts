declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      remove: (id: string) => void;
    };
  }
}

let scriptLoaded: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptLoaded) {
    scriptLoaded = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("captcha script failed"));
      document.head.appendChild(s);
    });
  }
  return scriptLoaded;
}

/**
 * Solves an interactive captcha via a temporary overlay.
 * Resolves with token, or "" when captcha isn't configured (dev mode).
 * Rejects only on user cancel (backdrop click).
 */
export async function solveCaptcha(sitekey: string | null): Promise<string> {
  if (!sitekey) return "";
  await loadScript().catch(() => {
    throw new Error("captcha unavailable");
  });
  return new Promise((resolve, reject) => {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:999;display:flex;align-items:center;justify-content:center";
    const box = document.createElement("div");
    box.style.cssText = "background:#fff;border-radius:12px;padding:16px";
    overlay.appendChild(box);
    const cancel = document.createElement("button");
    cancel.textContent = "×";
    cancel.style.cssText = "position:absolute;top:12px;right:16px;border:none;background:none;font-size:24px;color:#fff";
    overlay.appendChild(cancel);
    document.body.appendChild(overlay);
    const close = (v: string | null) => {
      overlay.remove();
      if (v === null) reject(new Error("captcha cancelled"));
      else resolve(v);
    };
    cancel.onclick = () => close(null);
    window.turnstile!.render(box, {
      sitekey,
      callback: (token: string) => close(token),
      "error-callback": () => close(""), // degrade: let server decide
    });
  });
}
