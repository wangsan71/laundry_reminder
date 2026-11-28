const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function now(): number {
  return Math.floor(Date.now() / 1000);
}

export function randomBase62(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = "";
  for (let i = 0; i < len; i++) out += BASE62[bytes[i] % 62];
  return out;
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function base64url(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function utf8(s: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(s);
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", utf8(s));
  return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** PBKDF2-SHA256, 100k iterations — max affordable on Workers CPU limit. */
export async function hashPassword(password: string, saltB64: string, iterations = 100_000): Promise<string> {
  const salt = base64urlToBytes(saltB64);
  const key = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return base64url(bits);
}

export function makeSalt(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** UTC day string YYYY-MM-DD for a unix timestamp. */
export function utcDate(tsSec: number): string {
  return new Date(tsSec * 1000).toISOString().slice(0, 10);
}

export function utcDayStart(tsSec: number): number {
  return Math.floor(tsSec / 86400) * 86400;
}

/** Timing-safe-ish constant length compare via hashes. */
export function safeEqual(a: string, b: string): Promise<boolean> {
  return (async () => {
    const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
    if (ha.length !== hb.length) return false;
    let diff = 0;
    for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
    return diff === 0;
  })();
}
