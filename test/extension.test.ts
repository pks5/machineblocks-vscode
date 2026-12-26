import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activate, deactivate } from "../src/extension";
import { Uri, createTextDocument, extensions, languages, mock, outputLines, window } from "./mocks/vscode";
import { error, fakeApi, fakeCompiler, report } from "./helpers";

function context() {
  return { subscriptions: [] as { dispose(): void }[], extensionPath: "/ext" };
}

describe("activate", () => {
  beforeEach(() => mock.reset());

  it("needs the BlockML extension", async () => {
    await activate(context() as never);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "MachineBlocks needs the BlockML extension (blockml.blockml).",
    );
  });

  it("refuses an unsupported API version", async () => {
    extensions.registry.set("blockml.blockml", { activate: async () => ({ ...fakeApi(), apiVersion: 2 }) });
    await activate(context() as never);
    expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("provides 2"));
  });

  it("registers both providers and reports compile results", async () => {
    const api = fakeApi();
    extensions.registry.set("blockml.blockml", { activate: vi.fn(async () => api) });
    const compiler = fakeCompiler(() => report({ success: false, diagnostics: [] }));
    const ctx = context();
    await activate(ctx as never, { createCompiler: () => compiler });
    expect([...api.providers.keys()]).toEqual(["machineblocks.model", "machineblocks.presets"]);
    expect(languages.collections.map((collection) => collection.name)).toEqual(["machineblocks"]);

    const provider = api.providers.get("machineblocks.model") as { prepare(model: unknown): Promise<unknown> };
    await expect(
      provider.prepare({ uri: "file:///nowhere/x.bml", info: { fqn: "x" }, diagnostics: [] }),
    ).rejects.toThrow("not inside a MachineBlocks project");
    ctx.subscriptions.forEach((subscription) => subscription.dispose());
    expect(compiler.dispose).toHaveBeenCalled();
    deactivate();
  });

  it("compiles saved files of a project, logs them, and publishes diagnostics", async () => {
    const root = await mkdtemp(join(tmpdir(), "mb-ext-"));
    try {
      await writeFile(join(root, "package.json"), JSON.stringify({ blockml: { library: "./blocks/Library.bml" } }));
      const file = join(root, "blocks", "Brick.bml");
      const api = fakeApi();
      extensions.registry.set("blockml.blockml", { activate: async () => api });
      const compiler = fakeCompiler(() =>
        report({ rootDir: root, success: false, diagnostics: [error("Bad output path.", file)] }),
      );
      await activate(context() as never, { createCompiler: () => compiler });

      mock.save(createTextDocument(Uri.file(file)));
      await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalled());

      expect(compiler.calls).toEqual([{ rootDir: root, file, write: false }]);
      expect(outputLines.some((line) => line.endsWith(`failed ${file} (1 errors)`))).toBe(true);
      expect(languages.collections[0]!.get(Uri.file(file) as never)!.map((d) => d.message)).toEqual([
        "Bad output path.",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("asks the BlockML extension for type descriptions of a previewed model", async () => {
    const root = await mkdtemp(join(tmpdir(), "mb-ext-"));
    try {
      await writeFile(join(root, "package.json"), JSON.stringify({ blockml: { library: "./blocks/Library.bml" } }));
      const file = join(root, "blocks", "Brick.bml");
      const scad = join(root, "scad", "Brick.scad");
      const api = fakeApi();
      extensions.registry.set("blockml.blockml", { activate: async () => api });
      const compiler = fakeCompiler(() =>
        report({
          rootDir: root,
          outDir: join(root, "scad"),
          files: [{ path: "Brick.scad", absolutePath: scad, rootFile: false, content: "cube(1);\n" }],
        }),
      );
      await activate(context() as never, { createCompiler: () => compiler });
      const provider = api.providers.get("machineblocks.model") as { prepare(model: unknown): Promise<unknown> };
      const uri = Uri.file(file);
      await expect(provider.prepare({ uri: uri.toString(), info: { fqn: "a.Brick" }, diagnostics: [] })).resolves.toMatchObject({
        customizer: { blockFqn: "a.Brick", fields: [] },
      });
      expect(api.getBlockModel).toHaveBeenCalledWith(expect.objectContaining({ fsPath: file }), { includeTypeDescriptions: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refreshes previews when the renderer or persist setting changes", async () => {
    const api = fakeApi();
    extensions.registry.set("blockml.blockml", { activate: async () => api });
    const ctx = context();
    await activate(ctx as never, { createCompiler: () => fakeCompiler() });
    mock.changeConfiguration("machineblocks.compileOnSave");
    expect(api.refreshPreviews).not.toHaveBeenCalled();
    mock.changeConfiguration("machineblocks.renderer");
    await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalled());
    mock.setConfiguration("machineblocks.persistCompileOutput", true);
    mock.changeConfiguration("machineblocks.persistCompileOutput");
    await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalledTimes(2));
    ctx.subscriptions.forEach((subscription) => subscription.dispose());
  });
});
