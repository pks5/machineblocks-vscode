import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");
const SCRIPT = resolve(ROOT, "scripts/vbump.mjs");

function run(args: string[]): string {
  return execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
}

describe("vbump", () => {
  it("prints usage without changing files", () => {
    const before = readFileSync(resolve(ROOT, "package.json"), "utf8");
    expect(() => run([])).toThrow();
    expect(readFileSync(resolve(ROOT, "package.json"), "utf8")).toBe(before);
  });

  it("dry-runs a patch bump from the package.json version", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { version: string };
    const bml = readFileSync(resolve(ROOT, "blocks/com/machineblocks/vscode/MachineBlocksExtension.bml"), "utf8");
    const bmlVersion = /<version type="type:Version">\s*<value>([^<]+)<\/value>/.exec(bml)?.[1];
    if (bmlVersion !== pkg.version) {
      expect(() => run(["patch", "--dry-run"])).toThrow(/not in sync/);
      return;
    }
    const [major, minor, patch] = pkg.version.split(".").map(Number);
    const output = run(["patch", "--dry-run"]);
    expect(output).toContain(`Dry run: vbump:patch  ${pkg.version} → ${major}.${minor}.${patch! + 1}`);
    expect(JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).version).toBe(pkg.version);
  });
});
