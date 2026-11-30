#!/usr/bin/env node
/**
 * Generate favicon, apple-touch-icon, and PWA icons to match the login-page logo.
 *
 * Canonical source: .auth-brand .logo in src/web/public/styles.css
 *   64×64, border-radius 18px, background #46ACC2 (Pacific Blue / --primary),
 *   color #FFFFFF (--primary-ink). Glyph is icon("washer", 34) from
 *   src/web/utils.ts: stroke SVG (fill none, stroke currentColor, stroke-width 2,
 *   round caps/joins, viewBox 0 0 24 24) — rounded body, drum circle, TWO
 *   control dots (M8 6h.01 and M12 6h.01). Not a 3-dot drum-only mark.
 *
 * Jimp pixel colors are packed 0xRRGGBBAA (use rgbaToInt). Do NOT pack
 * 0xAARRGGBB: that previously wrote intended #46ACC2 / #FAFAFF as
 * RGBA (255, 70, 172, 194) — hot pink #FF46AC at ~76% opacity.
 * Login ink is #FFFFFF, not ghost #FAFAFF.
 *
 * Output: dist/web/icons/{icon-192.png,icon-512.png,icon-maskable-512.png,apple-touch-icon.png}
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Jimp, rgbaToInt } from "jimp";

const BG = { r: 0x46, g: 0xac, b: 0xc2 }; // Pacific Blue #46ACC2
const FG = { r: 0xff, g: 0xff, b: 0xff }; // login --primary-ink #FFFFFF
const LOGO_SIZE = 64;
const LOGO_RADIUS = 18;
const GLYPH_SIZE = 34; // icon("washer", 34) inside the 64×64 logo
const VIEW = 24;
const STROKE = 2;

function pack(r, g, b, a = 255) {
  return rgbaToInt(
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b))),
    Math.max(0, Math.min(255, Math.round(a))),
  );
}

function clamp01(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function coverageFromDist(dist) {
  return clamp01(0.5 - dist);
}

/** Signed distance to a rounded rectangle centered at (cx, cy). */
function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function washerCoverage(px, py, origin, scale) {
  const vx = (px - origin) / scale;
  const vy = (py - origin) / scale;
  const hs = STROKE / 2;
  // <rect x="4" y="2" width="16" height="20" rx="2"/>
  const body = Math.abs(sdRoundedBox(vx, vy, 12, 12, 8, 10, 2)) - hs;
  // <circle cx="12" cy="13" r="5"/>
  const drum = Math.abs(sdCircle(vx, vy, 12, 13, 5)) - hs;
  // M8 6h.01 / M12 6h.01 with round caps → discs of radius stroke/2
  const d1 = sdCircle(vx, vy, 8, 6, hs);
  const d2 = sdCircle(vx, vy, 12, 6, hs);
  return coverageFromDist(Math.min(body, drum, d1, d2));
}

function drawIcon(size, { maskable = false } = {}) {
  const img = new Jimp({ width: size, height: size, color: 0x00000000 });
  // Maskable: fill the whole square so OS masks don't show transparent corners;
  // the washer stays in the centre ~53% (34/64), inside the 80% safe zone.
  const radius = maskable ? 0 : (LOGO_RADIUS / LOGO_SIZE) * size;
  const glyph = (GLYPH_SIZE / LOGO_SIZE) * size;
  const origin = (size - glyph) / 2;
  const scale = glyph / VIEW;
  const cx = size / 2;
  const cy = size / 2;
  const hw = size / 2;
  const hh = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const bgCov = maskable ? 1 : coverageFromDist(sdRoundedBox(px, py, cx, cy, hw, hh, radius));
      if (bgCov <= 0) continue;
      const gCov = washerCoverage(px, py, origin, scale);
      const r = FG.r * gCov + BG.r * (1 - gCov);
      const g = FG.g * gCov + BG.g * (1 - gCov);
      const b = FG.b * gCov + BG.b * (1 - gCov);
      img.setPixelColor(pack(r, g, b, 255 * bgCov), x, y);
    }
  }
  return img;
}

export { drawIcon };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  mkdirSync("dist/web/icons", { recursive: true });
  writeFileSync("dist/web/icons/icon-192.png", await drawIcon(192).getBuffer("image/png"));
  writeFileSync("dist/web/icons/icon-512.png", await drawIcon(512).getBuffer("image/png"));
  writeFileSync("dist/web/icons/icon-maskable-512.png", await drawIcon(512, { maskable: true }).getBuffer("image/png"));
  writeFileSync("dist/web/icons/apple-touch-icon.png", await drawIcon(180).getBuffer("image/png"));
  console.log("icons generated");
}
