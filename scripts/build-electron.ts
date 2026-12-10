import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node" as const,
  target: "node22",
  format: "cjs" as const,
  external: ["electron"],
  sourcemap: true,
};

await Promise.all([
  build({ ...common, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs" }),
  build({ ...common, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs" }),
]);
