/** Pure route-parsing and redirect helpers (no DOM dependencies). */

export function parseScanHash(hash: string): { pid: string; preview: boolean } | null {
  const m = hash.match(/^#\/scan\/([\w-]+)(?:\?(.*))?$/);
  if (!m) return null;
  const preview = new URLSearchParams(m[2] ?? "").get("preview") === "1";
  return { pid: m[1], preview };
}

export function shouldOpenQuickForScan(
  pid: string,
  preview: boolean,
  myPublicId: string | null | undefined,
): boolean {
  return Boolean(myPublicId) && myPublicId === pid && !preview;
}

export function sanitizeNextHash(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.startsWith("#/") || raw.startsWith("#//")) return null;
  if (/^#\/(login|register|reset|admin)(?:$|\?|\/)/.test(raw)) return null;
  return raw;
}

export function extractNextHash(hash: string): string | null {
  const idx = hash.indexOf("?");
  if (idx === -1) return null;
  const raw = new URLSearchParams(hash.slice(idx + 1)).get("next");
  return sanitizeNextHash(raw);
}
