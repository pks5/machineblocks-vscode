// Builds the extension host bundle, the compile worker, and the webview bundle.
// Usage: node scripts/build.mjs [--watch] [--production]
import { context } from "esbuild";

const watch = process.argv.includes("--watch");
const production = process.argv.includes("--production");

const common = {
  bundle: true,
  sourcemap: !production,
  minify: production,
  logLevel: "info",
};

const builds = [
  {
    ...common,
    entryPoints: { extension: "src/extension.ts", compileWorker: "src/compile/compileWorker.ts" },
    outdir: "out",
    platform: "node",
    format: "cjs",
    target: "node20",
    // vscode exists only in the extension host; the MachineBlocks CLI is ESM and reads its own package files.
    external: ["vscode", "@machineblocks/cli"],
  },
  {
    ...common,
    entryPoints: { preview: "src/webview/main.tsx" },
    outdir: "media",
    platform: "browser",
    format: "iife",
    target: "es2022",
    jsx: "automatic",
    // A linked @machineblocks/geometry-engine resolves react and three from its own checkout; one copy each.
    alias: { react: "./node_modules/react", "react-dom": "./node_modules/react-dom", three: "./node_modules/three" },
    define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
  },
];

const contexts = await Promise.all(builds.map((options) => context(options)));
if (watch) {
  await Promise.all(contexts.map((ctx) => ctx.watch()));
} else {
  await Promise.all(contexts.map((ctx) => ctx.rebuild()));
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
}
