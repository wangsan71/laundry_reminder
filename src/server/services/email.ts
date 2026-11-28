import type { Env } from "../env.js";
import { base64url, utf8 } from "../util.js";

/** Aliyun RPC percent-encoding (RFC 3986 with their tweaks). */
function percentEncode(s: string): string {
  return encodeURIComponent(s)
    .replace(/\+/g, "%20")
    .replace(/\*/g, "%2A")
    .replace(/%7E/g, "~");
}

function aliyunEncode(v: string): string {
  // base64url → standard base64 is fine for signature-nonce; keep simple
  return v;
}

async function hmacSha1Base64(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, utf8(data));
  const bytes = new Uint8Array(sig);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Aliyun DirectMail SingleSendMail over the RPC API (WebCrypto-signed).
 * Returns false (and logs) when not configured — dev mode prints the link.
 */
export async function sendResetEmail(env: Env, to: string, subject: string, htmlBody: string): Promise<boolean> {
  const { DIRECTMAIL_ACCESS_KEY_ID, DIRECTMAIL_ACCESS_KEY_SECRET, DIRECTMAIL_ACCOUNT_NAME } = env;
  if (!DIRECTMAIL_ACCESS_KEY_ID || !DIRECTMAIL_ACCESS_KEY_SECRET || !DIRECTMAIL_ACCOUNT_NAME) {
    console.log(`[email:not-configured] would send to ${to}: ${htmlBody}`);
    return false;
  }
  const params: Record<string, string> = {
    Action: "SingleSendMail",
    Version: "2015-11-23",
    Format: "JSON",
    AccessKeyId: DIRECTMAIL_ACCESS_KEY_ID,
    RegionId: env.DIRECTMAIL_REGION_ID || "ap-southeast-1",
    SignatureMethod: "HMAC-SHA1",
    SignatureVersion: "1.0",
    SignatureNonce: base64url(crypto.getRandomValues(new Uint8Array(16))),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    AccountName: DIRECTMAIL_ACCOUNT_NAME,
    AddressType: "1",
    ReplyToAddress: "true",
    ToAddress: to,
    Subject: subject,
    HtmlBody: htmlBody,
  };
  if (env.DIRECTMAIL_NICKNAME) params.FromAlias = env.DIRECTMAIL_NICKNAME;

  const qs = Object.keys(params)
    .sort()
    .map((k) => `${percentEncode(k)}=${percentEncode(aliyunEncode(params[k]))}`)
    .join("&");
  const stringToSign = `POST&${percentEncode("/")}&${percentEncode(qs)}`;
  const signature = await hmacSha1Base64(`${DIRECTMAIL_ACCESS_KEY_SECRET}&`, stringToSign);

  const body = new URLSearchParams(params);
  body.set("Signature", signature);
  try {
    const res = await fetch("https://dm.aliyuncs.com/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) {
      console.error(`[email] DirectMail error ${res.status}: ${await res.text()}`);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[email] fetch failed", e);
    return false;
  }
}
