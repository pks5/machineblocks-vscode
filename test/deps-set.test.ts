import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");
const SCRIPT = resolve(ROOT, "scripts/deps-set.mjs");
const PACKAGE_JSON = resolve(ROOT, "package.json");

function run(args: string[]): string {
  return execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
}

function packageJson(): string {
  return readFileSync(PACKAGE_JSON, "utf8");
}

describe("deps:set", () => {
  it("prints usage without changing files", () => {
    const before = packageJson();
    expect(() => run([])).toThrow();
    expect(packageJson()).toBe(before);
  });

  it("lists core, toolchain, and mb-toolchain without changing files", () => {
    const before = packageJson();
    const pkg = JSON.parse(before) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    const core = run(["core"]);
    expect(core).toContain("core");
    expect(core).toContain(`dependencies  @blockml/core  ${pkg.dependencies["@blockml/core"]}`);
    expect(core).not.toContain("@blockml/cli");
    expect(core).not.toContain("@machineblocks/");

    const toolchain = run(["toolchain"]);
    expect(toolchain).toContain("toolchain");
    expect(toolchain).toContain(`devDependencies  @blockml/cli  ${pkg.devDependencies["@blockml/cli"]}`);
    expect(toolchain).toContain(`devDependencies  @blockml/lsp  ${pkg.devDependencies["@blockml/lsp"]}`);
    expect(toolchain).toContain(`devDependencies  @blockml/parser  ${pkg.devDependencies["@blockml/parser"]}`);
    expect(toolchain).not.toContain("@blockml/core");
    expect(toolchain).not.toContain("@machineblocks/");

    const mbToolchain = run(["mb-toolchain"]);
    expect(mbToolchain).toContain("mb-toolchain");
    expect(mbToolchain).toContain(
      `dependencies  @machineblocks/cli  ${pkg.dependencies["@machineblocks/cli"]}`,
    );
    expect(mbToolchain).toContain(
      `devDependencies  @machineblocks/geometry-engine  ${pkg.devDependencies["@machineblocks/geometry-engine"]}`,
    );
    expect(mbToolchain).not.toContain("@blockml/");

    expect(packageJson()).toBe(before);
  });

  it("dry-runs mb-toolchain without changing files", () => {
    const before = packageJson();
    const pkg = JSON.parse(before) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const cliRange = pkg.dependencies["@machineblocks/cli"]!;
    const engineRange = pkg.devDependencies["@machineblocks/geometry-engine"]!;
    const output = run(["mb-toolchain", "99.0.0", "--dry-run"]);
    expect(output).toContain("Dry run: deps:set mb-toolchain  99.0.0");
    expect(output).toContain(
      `set  package.json  dependencies  @machineblocks/cli  ${cliRange} → ${cliRange[0] === "^" || cliRange[0] === "~" ? cliRange[0] : ""}99.0.0`,
    );
    expect(output).toContain(
      `set  package.json  devDependencies  @machineblocks/geometry-engine  ${engineRange} → ${engineRange[0] === "^" || engineRange[0] === "~" ? engineRange[0] : ""}99.0.0`,
    );
    expect(packageJson()).toBe(before);
  });

  it("rejects an unknown family", () => {
    const before = packageJson();
    expect(() => run(["unknown"])).toThrow(/Unknown family: unknown/);
    expect(packageJson()).toBe(before);
  });
});
