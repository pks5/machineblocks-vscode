import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activate, deactivate } from "../src/extension";
import { INIT_COMMAND, UPDATE_COMMAND } from "../src/projectCommands";
import { Uri, commands, createTextDocument, extensions, languages, mock, outputLines, window } from "./mocks/vscode";
import { writePackage } from "./engineFixtures";
import { ENGINE, error, fakeApi, fakeCompiler, report } from "./helpers";

function context() {
  const state = new Map<string, unknown>();
  return {
    subscriptions: [] as { dispose(): void }[],
    extensionPath: "/ext",
    globalStorageUri: Uri.file(join(tmpdir(), "mb-ext-storage-unused")),
    globalState: {
      get: <T>(key: string) => state.get(key) as T | undefined,
      update: async (key: string, value: unknown) => {
        state.set(key, value);
      },
    },
  };
}

const offline = {
  install: async () => {
    throw new Error("offline.");
  },
};

describe("activate", () => {
  beforeEach(() => mock.reset());

  it("needs the BlockML extension", async () => {
    await activate(context() as never);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "MachineBlocks needs the BlockML extension (blockml.blockml).",
    );
    expect([...commands.handlers.keys()]).toEqual([INIT_COMMAND, UPDATE_COMMAND]);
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
    await activate(ctx as never, { createCompiler: () => compiler, engineOptions: offline });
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
      await activate(context() as never, { createCompiler: () => compiler, engineOptions: offline });

      mock.save(createTextDocument(Uri.file(file)));
      await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalled());

      expect(compiler.calls).toEqual([{ rootDir: root, file, engine: ENGINE, write: false }]);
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
      const engine = await writePackage(join(root, "engine"));
      await activate(context() as never, {
        createCompiler: () => compiler,
        engineOptions: { ...offline, localPath: () => engine },
      });
      const provider = api.providers.get("machineblocks.model") as {
        prepare(model: unknown, token: unknown, preview: unknown): Promise<unknown>;
      };
      const uri = Uri.file(file);
      const preview = { uri, rendererId: "machineblocks.model", asWebviewUri: (target: Uri) => target };
      await expect(
        provider.prepare({ uri: uri.toString(), info: { fqn: "a.Brick" }, diagnostics: [] }, {}, preview),
      ).resolves.toMatchObject({
        engine: { id: "openscad-wasm", version: "3.0.3" },
        payload: { entry: "Brick.scad" },
        customizer: { blockFqn: "a.Brick", fields: [] },
      });
      expect(api.getBlockModel).toHaveBeenCalledWith(expect.objectContaining({ fsPath: file }), { includeTypeDescriptions: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refreshes previews when the geometry engine or persist setting changes", async () => {
    const api = fakeApi();
    extensions.registry.set("blockml.blockml", { activate: async () => api });
    const ctx = context();
    await activate(ctx as never, { createCompiler: () => fakeCompiler(), engineOptions: offline });
    mock.changeConfiguration("machineblocks.compileOnSave");
    expect(api.refreshPreviews).not.toHaveBeenCalled();
    mock.changeConfiguration("machineblocks.geometryEngine");
    await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalled());
    mock.changeConfiguration("machineblocks.geometryEnginePath");
    await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalledTimes(2));
    mock.setConfiguration("machineblocks.persistCompileOutput", true);
    mock.changeConfiguration("machineblocks.persistCompileOutput");
    await vi.waitFor(() => expect(api.refreshPreviews).toHaveBeenCalledTimes(3));
    ctx.subscriptions.forEach((subscription) => subscription.dispose());
  });
});
