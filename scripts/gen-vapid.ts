/**
 * Generate VAPID key material for .env / wrangler secrets.
 * Run: npx tsx scripts/gen-vapid.ts
 */
export {};

const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
const raw = await crypto.subtle.exportKey("raw", pair.publicKey); // 65-byte uncompressed point
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

function b64url(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

console.log("VAPID_PUBLIC_KEY=" + b64url(raw));
console.log("VAPID_PRIVATE_KEY=" + jwk.d);
console.log('VAPID_SUBJECT="mailto:you@example.com"  # replace with a real contact');
