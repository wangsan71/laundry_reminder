// Bundle the service worker to dist/web/sw.js (fixed name, no hashing).
import { build } from "esbuild";
import { mkdirSync } from "node:fs";

mkdirSync("dist/web", { recursive: true });
await build({
  entryPoints: ["src/web/sw.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: "dist/web/sw.js",
  minify: true,
});
console.log("sw.js built");
