// Generate app icons with jimp (dependency-light pixel drawing).
// Output: dist/web/icons/{icon-192.png,icon-512.png,icon-maskable-512.png,apple-touch-icon.png}
import { mkdirSync, writeFileSync } from "node:fs";
import { Jimp } from "jimp";

const BG = { r: 70, g: 172, b: 194 }; // Pacific Blue #46ACC2
const FG = { r: 250, g: 250, b: 255 }; // Ghost White #FAFAFF

function drawIcon(size, { fullBleed = false }) {
  const img = new Jimp({ width: size, height: size, color: 0x00000000 });
  const s = size;
  const pad = fullBleed ? s * 0.14 : 0;
  const radius = fullBleed ? 0 : s * 0.18;
  const box = { x0: pad, y0: pad, x1: s - pad, y1: s - pad };

  const inRounded = (x, y) => {
    const r = radius;
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return false;
    const dx = Math.max(box.x0 + r - x, 0, x - (box.x1 - r));
    const dy = Math.max(box.y0 + r - y, 0, y - (box.y1 - r));
    return dx * dx + dy * dy <= r * r;
  };
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if (inRounded(x, y)) img.setPixelColor(rgb(BG), x, y);
    }
  }

  // Drum: outer ring + inner circle
  const cxx = s / 2;
  const cyy = s * 0.56;
  const rOut = s * (fullBleed ? 0.24 : 0.28);
  const rIn = rOut * 0.72;
  for (let y = cyy - rOut; y <= cyy + rOut; y++) {
    for (let x = cxx - rOut; x <= cxx + rOut; x++) {
      const d2 = (x - cxx) ** 2 + (y - cyy) ** 2;
      if (d2 <= rOut * rOut && d2 > rIn * rIn) img.setPixelColor(rgb(FG), x | 0, y | 0);
    }
  }
  // Control dots on top bar
  const dotY = s * 0.24;
  for (let i = 0; i < 3; i++) {
    const dx = cxx - s * 0.18 + i * s * 0.18;
    const dr = s * 0.03;
    for (let y = dotY - dr; y <= dotY + dr; y++) {
      for (let x = dx - dr; x <= dx + dr; x++) {
        if ((x - dx) ** 2 + (y - dotY) ** 2 <= dr * dr) img.setPixelColor(rgb(FG), x | 0, y | 0);
      }
    }
  }
  return img;
}

function rgb(c) {
  return ((255 << 24) | (c.r << 16) | (c.g << 8) | c.b) >>> 0;
}

mkdirSync("dist/web/icons", { recursive: true });
writeFileSync("dist/web/icons/icon-192.png", await drawIcon(192, {}).getBuffer("image/png"));
writeFileSync("dist/web/icons/icon-512.png", await drawIcon(512, {}).getBuffer("image/png"));
writeFileSync("dist/web/icons/icon-maskable-512.png", await drawIcon(512, { fullBleed: true }).getBuffer("image/png"));
writeFileSync("dist/web/icons/apple-touch-icon.png", await drawIcon(180, {}).getBuffer("image/png"));
console.log("icons generated");
