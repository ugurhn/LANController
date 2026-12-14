import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
copyFileSync("public/manifest.json", "dist/manifest.json");
cpSync("public/icons", "dist/icons", { recursive: true });

await Promise.all([
  build({
    entryPoints: ["src/background/index.ts"],
    outfile: "dist/background.js",
    bundle: true,
    format: "esm",
    target: "es2022",
  }),
  build({
    entryPoints: [
      "src/content/frame_sensor.ts",
      "src/content/page_bridge.ts",
      "src/content/top_intelligence.ts",
    ],
    outdir: "dist",
    bundle: true,
    format: "iife",
    target: "es2022",
  }),
]);
