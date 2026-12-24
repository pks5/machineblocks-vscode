import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findProjectRoot } from "../src/project";

describe("findProjectRoot", () => {
  let base: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "mb-root-"));
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("returns the nearest directory whose package.json declares blockml.library", async () => {
    await writeFile(join(base, "package.json"), JSON.stringify({ blockml: { library: "./blocks/a/Library.bml" } }));
    const nested = join(base, "packages", "lib");
    await mkdir(join(nested, "blocks", "a"), { recursive: true });
    await writeFile(join(nested, "package.json"), JSON.stringify({ name: "no-library" }));
    expect(await findProjectRoot(join(nested, "blocks", "a", "Brick.bml"))).toBe(base);

    await writeFile(join(nested, "package.json"), JSON.stringify({ blockml: { library: "./blocks/a/Library.bml" } }));
    expect(await findProjectRoot(join(nested, "blocks", "a", "Brick.bml"))).toBe(nested);
  });

  it("skips unreadable manifests and gives up at the file system root", async () => {
    await writeFile(join(base, "package.json"), "{ not json");
    expect(await findProjectRoot(join(base, "Brick.bml"))).toBeUndefined();
  });
});
