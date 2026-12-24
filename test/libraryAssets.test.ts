import type { CollectedScad } from "@machineblocks/scad-renderer";
import { beforeEach, describe, expect, it } from "vitest";
import { withLibraryAssets } from "../src/preview/libraryAssets";
import { files, mock } from "./mocks/vscode";

const CORE = "/ws/project/node_modules/@machineblocks/core";

function collected(mainReal = "/ws/project/scad/x/Brick.scad", mainPath = "/project/scad/x/Brick.scad"): CollectedScad {
  return {
    mainPath,
    source: "brick();",
    files: [{ path: "/project/node_modules/@machineblocks/core/lib/block.scad", content: "module b() {}" }],
    realPaths: {
      [mainPath]: mainReal,
      "/project/node_modules/@machineblocks/core/lib/block.scad": `${CORE}/lib/block.scad`,
    },
    missing: [],
    unresolved: [],
  };
}

describe("withLibraryAssets", () => {
  beforeEach(() => {
    mock.reset();
    mock.writeFile("/ws/project/package.json", JSON.stringify({ name: "project" }));
    mock.writeFile(`${CORE}/package.json`, JSON.stringify({ name: "@machineblocks/core" }));
    mock.writeFile(`${CORE}/lib/block.scad`, "module b() {}");
  });

  it("adds the pattern files of the core package beside its library files", async () => {
    mock.writeFile(`${CORE}/pattern/bolt.svg`, "<svg/>");
    mock.writeFile(`${CORE}/pattern/anchor.svg`, "<svg a/>");
    mock.writeFile(`${CORE}/pattern/sub/nested.svg`, "<svg/>");
    const result = await withLibraryAssets(collected());
    expect(result.files.map((file) => file.path)).toEqual([
      "/project/node_modules/@machineblocks/core/lib/block.scad",
      "/project/node_modules/@machineblocks/core/pattern/anchor.svg",
      "/project/node_modules/@machineblocks/core/pattern/bolt.svg",
    ]);
    expect(result.realPaths["/project/node_modules/@machineblocks/core/pattern/bolt.svg"]).toBe(`${CORE}/pattern/bolt.svg`);
    expect(new TextDecoder().decode(result.files[2]!.content as Uint8Array)).toBe("<svg/>");
  });

  it("drops the dynamic references of the library whose assets it supplied", async () => {
    mock.writeFile(`${CORE}/pattern/bolt.svg`, "<svg/>");
    const base = collected();
    const at = (from: string, reason: "dynamic" | "malformed") => ({ from, line: 1, column: 1, reference: "f", reason });
    base.unresolved = [
      at(`${CORE}/lib/shape/svg3d.scad`, "dynamic"),
      at(`${CORE}/lib/shape/svg3d.scad`, "malformed"),
      at("/ws/project/scad/x/Brick.scad", "dynamic"),
    ];
    const result = await withLibraryAssets(base);
    expect(result.unresolved.map((reference) => [reference.from, reference.reason])).toEqual([
      [`${CORE}/lib/shape/svg3d.scad`, "malformed"],
      ["/ws/project/scad/x/Brick.scad", "dynamic"],
    ]);
  });

  it("hands binary contents over as plain Uint8Array, not as Node.js Buffer", async () => {
    files.set(`${CORE}/pattern/bolt.svg`, Buffer.from("<svg/>"));
    const result = await withLibraryAssets(collected());
    const content = result.files[1]!.content as Uint8Array;
    expect(content.constructor).toBe(Uint8Array);
    expect(new TextDecoder().decode(content)).toBe("<svg/>");
  });

  it("maps the files when the project tree starts at the file system root", async () => {
    mock.writeFile(`${CORE}/pattern/bolt.svg`, "<svg/>");
    const result = await withLibraryAssets(collected("/elsewhere/Brick.scad", "/project/elsewhere/Brick.scad"));
    expect(result.realPaths["/project/ws/project/node_modules/@machineblocks/core/pattern/bolt.svg"]).toBe(
      `${CORE}/pattern/bolt.svg`,
    );
  });

  it("leaves the collection unchanged when nothing can be added", async () => {
    const plain = collected();
    expect(await withLibraryAssets(plain)).toBe(plain);

    mock.writeFile(`${CORE}/pattern/bolt.svg`, "<svg/>");
    const outside = collected("/ws/project/scad/x/Brick.scad", "/main.scad");
    expect(await withLibraryAssets(outside)).toBe(outside);
    const moved = collected("/ws/project/other/Brick.scad");
    expect(await withLibraryAssets(moved)).toBe(moved);

    mock.writeFile(`${CORE}/package.json`, "{ broken");
    const broken = collected();
    expect(await withLibraryAssets(broken)).toBe(broken);
    mock.writeFile(`${CORE}/package.json`, JSON.stringify({ version: "1" }));
    expect(await withLibraryAssets(broken)).toBe(broken);
  });

  it("does not replace files that were collected already", async () => {
    mock.writeFile(`${CORE}/pattern/bolt.svg`, "<svg/>");
    const base = collected();
    base.realPaths["/project/node_modules/@machineblocks/core/pattern/bolt.svg"] = `${CORE}/pattern/bolt.svg`;
    expect(await withLibraryAssets(base)).toBe(base);
  });
});
