import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The vscode module only exists inside the extension host; tests use an in-memory stand-in.
    alias: [{ find: /^vscode$/, replacement: resolve("test/mocks/vscode.ts") }],
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // React view and page bootstrap need a webview with WebGL; covered by the manual test.
      exclude: ["**/*.d.ts", "src/blockmlApi.ts", "src/webview/main.tsx", "src/webview/PreviewApp.tsx"],
      reporter: ["text", "text-summary", "html", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: {
        lines: 80,
        statements: 80,
        branches: 75,
        functions: 90,
      },
    },
  },
});
