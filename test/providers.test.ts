import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompiledOutput, EngineHostContext, GeometryEngineHost } from "@machineblocks/geometry-engine";
import { CompileService } from "../src/compile/compileService";
import { AddonDiagnostics } from "../src/compile/diagnostics";
import type { CompileOptions } from "../src/compile/types";
import type { LoadedEngine } from "../src/engine/geometryEngines";
import { compileOutputReader } from "../src/preview/engineContext";
import { PreviewTracker } from "../src/preview/previewTracker";
import { ModelPreviewProvider, PresetsPreviewProvider, compiledOutput, presetTarget } from "../src/preview/providers";
import { MockDiagnosticCollection, Uri, mock, workspace } from "./mocks/vscode";
import { BLOCKS, ENGINE, OUT, ROOT, blockModel, error, fakeCompiler, output, report } from "./helpers";

const BRICK_BML = `${BLOCKS}/Brick.bml`;
const PRESETS_BML = `${BLOCKS}/BrickPresets.bml`;
const BRICK_SCAD = `${OUT}/Brick.scad`;
const BRICK_JSON = `${OUT}/Brick.json`;
const ENGINE_ROOT = "/storage/engines/openscad-wasm@3.0.1";
const PRESET_JSON = JSON.stringify({ parameterSets: { "Brick 1x1": {}, "Brick 2x2": {} } });
const BRICK_SOURCE = "brick();\n";

function compiledOutputs(options: CompileOptions) {
  if (options.file === PRESETS_BML) {
    mock.writeFile(BRICK_JSON, PRESET_JSON);
    return report({ files: [output(BRICK_JSON, PRESET_JSON)] });
  }
  mock.writeFile(BRICK_SCAD, BRICK_SOURCE);
  return report({ files: [output(BRICK_SCAD, BRICK_SOURCE)] });
}

const decode = (bytes: string | Uint8Array | undefined) =>
  bytes === undefined ? undefined : typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);

/** Engine host that reads the first output file and compiles the definitions it is told to. */
function fakeHost(definitions: string[] = []) {
  const contexts: EngineHostContext[] = [];
  const host: GeometryEngineHost = {
    prepareModel: vi.fn(async (compiled: CompiledOutput, context: EngineHostContext) => {
      contexts.push(context);
      for (const fqn of definitions) {
        await context.compileDefinition(fqn);
      }
      const entry = compiled.files[0];
      return {
        payload: { source: decode(entry ? await context.readFile(entry.absolutePath) : undefined) },
        warnings: [{ severity: "warning" as const, message: "Not followed: x.scad" }],
        customization: { properties: [{ name: "size", effective: true }] },
      };
    }),
    preparePresets: vi.fn(async (target: CompiledOutput, catalog: CompiledOutput, context: EngineHostContext) => ({
      payload: {
        source: decode(await context.readFile(target.files[0]!.absolutePath)),
        presets: decode(await context.readFile(catalog.files[0]!.absolutePath)),
      },
      warnings: [],
      parameterSets: ["Brick 1x1", "Brick 2x2"],
    })),
  };
  return { host, contexts };
}

function fakeEngine(host: GeometryEngineHost, compileTarget = "machineblocks-v3-scad"): LoadedEngine {
  return {
    id: "openscad-wasm",
    displayName: "OpenSCAD WASM",
    version: "3.0.1",
    root: ENGINE_ROOT,
    manifest: {
      id: "openscad-wasm",
      displayName: "OpenSCAD WASM",
      apiVersion: 1,
      compileTarget,
      host: "./dist/host.cjs",
      webview: "./dist/webview.js",
    },
    host,
    webviewFile: `${ENGINE_ROOT}/dist/webview.js`,
  };
}

const preview = {
  uri: Uri.file(BRICK_BML),
  rendererId: "machineblocks.model",
  postMessage: vi.fn(async () => true),
  refresh: vi.fn(async () => {}),
  asWebviewUri: (uri: Uri) => Uri.parse(`https://webview${uri.fsPath}`),
};

function setup(
  result: (options: CompileOptions) => ReturnType<typeof report> = compiledOutputs,
  engine: Promise<LoadedEngine> = Promise.resolve(fakeEngine(fakeHost().host)),
) {
  const compiler = fakeCompiler(result);
  const service = new CompileService(compiler);
  const tracker = new PreviewTracker();
  const collection = new MockDiagnosticCollection("machineblocks");
  const diagnostics = new AddonDiagnostics(collection as never);
  const engines = { current: vi.fn(() => engine), resourceRoots: vi.fn(() => ["/storage/engines"]) };
  const services = { compiler: service, tracker, diagnostics, engines, findRoot: async () => ROOT };
  return { compiler, service, tracker, collection, services, engines };
}

const presetsModel = () =>
  blockModel(PRESETS_BML, {}, {
    baseType: "com.machineblocks.bml.core.BlockPresets",
    baseTypeExpression: {
      kind: "named",
      fqn: "com.machineblocks.bml.core.BlockPresets",
      typeArguments: [{ kind: "named", fqn: "com.acme.examples.Brick" }],
    },
  });

describe("ModelPreviewProvider.prepare", () => {
  beforeEach(() => mock.reset());

  it("compiles once and hands the in-memory output to the selected engine", async () => {
    const { compiler, services, tracker } = setup();
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never);
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: BRICK_BML, engine: ENGINE, write: false }]);
    expect(prepared).toMatchObject({
      engine: {
        id: "openscad-wasm",
        displayName: "OpenSCAD WASM",
        version: "3.0.1",
        script: `https://webview${ENGINE_ROOT}/dist/webview.js`,
        baseUrl: `https://webview${ENGINE_ROOT}/`,
      },
      payload: { source: BRICK_SOURCE },
      warnings: [{ severity: "warning", message: "Not followed: x.scad" }],
      customization: { properties: [{ name: "size", effective: true }] },
      blockName: "Brick",
    });
    expect(tracker.all().map((t) => t.rendererId)).toEqual(["machineblocks.model"]);
  });

  it("uses the last report without compiling again, even when persisted files are gone", async () => {
    const { compiler, service, services } = setup();
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    mock.reset();
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never);
    expect(compiler.calls).toHaveLength(1);
    expect(prepared.payload).toEqual({ source: BRICK_SOURCE });
  });

  it("offers the engine storage as webview resource roots", () => {
    const { services } = setup();
    expect(new ModelPreviewProvider(services).localResourceRoots().map((uri) => uri.fsPath)).toEqual(["/storage/engines"]);
  });

  it("needs a preview handle that can create webview URIs", async () => {
    const { services } = setup();
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "The MachineBlocks preview needs BlockML extension 1.0.5 or newer to load its geometry engine.",
    );
  });

  it("refuses an engine that reads another compile target", async () => {
    const { services } = setup(compiledOutputs, Promise.resolve(fakeEngine(fakeHost().host, "other-target")));
    await expect(
      new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never),
    ).rejects.toThrow("The geometry engine OpenSCAD WASM reads other-target output, but MachineBlocks compiled machineblocks-v3-scad.");
  });

  it("reports an engine that cannot be installed, but a compile failure first", async () => {
    const unavailable = () => Promise.reject(new Error("The geometry engine could not be installed."));
    const { services } = setup(compiledOutputs, unavailable());
    await expect(
      new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never),
    ).rejects.toThrow("The geometry engine could not be installed.");
    const failed = setup(() => report({ success: false, diagnostics: [error("Broken", BRICK_BML)] }), unavailable());
    await expect(
      new ModelPreviewProvider(failed.services).prepare(blockModel(BRICK_BML), {} as never, preview as never),
    ).rejects.toThrow("Compiling Brick.bml failed: Broken (Brick.bml:3)");
  });

  it("throws a readable message when the compile fails", async () => {
    const failed = report({
      success: false,
      diagnostics: [
        error("Output path escapes the output directory.", BRICK_BML, "target", 12),
        error("Second", BRICK_BML),
        error("Third", BRICK_BML),
        error("Fourth", BRICK_BML),
        { ...error("just a warning", BRICK_BML), severity: "warning" },
      ],
    });
    const { services } = setup(() => failed);
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never)).rejects.toThrow(
      "Compiling Brick.bml failed: Output path escapes the output directory. (Brick.bml:12) Second (Brick.bml:3) Third (Brick.bml:3) …and 1 more; see the Problems view.",
    );
  });

  it("shows the failure of the last save instead of an outdated model", async () => {
    const { service, services } = setup(() => report({ success: false, diagnostics: [] }));
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never)).rejects.toThrow(
      "Compiling Brick.bml failed without an error message.",
    );
  });

  it("lets the engine compile definitions, which become jobs of the preview", async () => {
    const { host, contexts } = fakeHost(["com.acme.DefaultConfigSet"]);
    const CONFIG = `${ROOT}/scad/com/acme/DefaultConfigSet.scad`;
    const { compiler, services, tracker } = setup((options) => {
      if (options.selector === "com.acme.DefaultConfigSet") {
        return report({ files: [output(CONFIG, "function config() = 1;\n")] });
      }
      return compiledOutputs(options);
    }, Promise.resolve(fakeEngine(host)));
    await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never);
    expect(compiler.calls.map((call) => call.file ?? call.selector)).toEqual([BRICK_BML, "com.acme.DefaultConfigSet"]);
    expect(tracker.all()[0]!.jobs.map((job) => job.file ?? job.selector)).toEqual([BRICK_BML, "com.acme.DefaultConfigSet"]);
    expect(decode(await contexts[0]!.readFile(CONFIG))).toBe("function config() = 1;\n");
  });

  it("fails with the compile error of a definition the engine compiles", async () => {
    const { host } = fakeHost(["com.acme.DefaultConfigSet"]);
    const { services } = setup(
      (options) =>
        options.selector ? report({ success: false, diagnostics: [error("MB_CONFIG_SET_MISSING", ROOT)] }) : compiledOutputs(options),
      Promise.resolve(fakeEngine(host)),
    );
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML), {} as never, preview as never)).rejects.toThrow(
      "Compiling com.acme.DefaultConfigSet failed: MB_CONFIG_SET_MISSING",
    );
  });

  it("throws outside a MachineBlocks project", async () => {
    const { services } = setup();
    const provider = new ModelPreviewProvider({ ...services, findRoot: async () => undefined });
    await expect(provider.prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Brick.bml is not inside a MachineBlocks project: no package.json with blockml.library was found above it.",
    );
  });

  it("names the block after the file when the model has no FQN", async () => {
    const { services } = setup();
    const model = blockModel(BRICK_BML);
    model.info = { ...model.info, fqn: undefined };
    model.document = undefined;
    expect((await new ModelPreviewProvider(services).prepare(model, {} as never, preview as never)).blockName).toBe("Brick");
  });

  const sizeProperty = { kind: "property", name: "size", typeFqn: "acme.SizeXYZ", value: { kind: "literal", value: { x: 2 } } };

  it("adds the customizer from the typed model", async () => {
    const { services } = setup();
    const typedBlockModel = vi.fn(async () =>
      blockModel(BRICK_BML, { effectiveMembers: [sizeProperty] as never, typeDescriptions: {} }),
    );
    const prepared = await new ModelPreviewProvider({ ...services, typedBlockModel }).prepare(
      blockModel(BRICK_BML),
      {} as never,
      preview as never,
    );
    expect(typedBlockModel).toHaveBeenCalledWith(Uri.file(BRICK_BML));
    expect(prepared.customizer).toEqual({
      blockFqn: "com.acme.examples.Brick",
      fields: [{ name: "size", typeFqn: "acme.SizeXYZ", value: { x: 2 } }],
      types: {},
      typesAvailable: true,
    });
    expect(prepared.presetCatalogs).toEqual([]);
  });

  it("adds the preset catalogs of the block and none when the search fails", async () => {
    const { services } = setup();
    const catalog = { fqn: "com.acme.examples.BrickPresets", uri: `file://${PRESETS_BML}`, presets: [] };
    const presetCatalogs = vi.fn(async () => [catalog]);
    const prepared = await new ModelPreviewProvider({ ...services, presetCatalogs }).prepare(
      blockModel(BRICK_BML),
      {} as never,
      preview as never,
    );
    expect(presetCatalogs).toHaveBeenCalledWith("com.acme.examples.Brick");
    expect(prepared.presetCatalogs).toEqual([catalog]);
    const failing = await new ModelPreviewProvider({
      ...services,
      presetCatalogs: async () => {
        throw new Error("no server");
      },
    }).prepare(blockModel(BRICK_BML), {} as never, preview as never);
    expect(failing.presetCatalogs).toEqual([]);
  });

  it("falls back to the given model when the typed model is missing or fails", async () => {
    const { services } = setup();
    const given = blockModel(BRICK_BML, { effectiveMembers: [sizeProperty] as never });
    const missing = await new ModelPreviewProvider({ ...services, typedBlockModel: async () => blockModel(BRICK_BML) }).prepare(
      given,
      {} as never,
      preview as never,
    );
    expect(missing.customizer).toMatchObject({ fields: [{ name: "size" }], typesAvailable: false });
    const failing = await new ModelPreviewProvider({
      ...services,
      typedBlockModel: async () => {
        throw new Error("no server");
      },
    }).prepare(given, {} as never, preview as never);
    expect(failing.customizer?.fields).toHaveLength(1);
  });
});

describe("PresetsPreviewProvider.prepare", () => {
  beforeEach(() => mock.reset());

  it("hands T and the catalog output to the engine", async () => {
    const { compiler, services, tracker } = setup();
    const prepared = await new PresetsPreviewProvider(services).prepare(presetsModel(), {} as never, preview as never);
    expect(compiler.calls).toEqual([
      { rootDir: ROOT, selector: "com.acme.examples.Brick", engine: ENGINE, write: false },
      { rootDir: ROOT, file: PRESETS_BML, engine: ENGINE, write: false },
    ]);
    expect(prepared).toMatchObject({
      payload: { source: BRICK_SOURCE, presets: PRESET_JSON },
      blockName: "Brick",
      targetFqn: "com.acme.examples.Brick",
      parameterSets: ["Brick 1x1", "Brick 2x2"],
    });
    expect(tracker.all()[0]!.jobs.map((job) => job.selector ?? job.file)).toEqual([PRESETS_BML, "com.acme.examples.Brick"]);
  });

  it("fails without a directly bound T", async () => {
    const { services } = setup();
    const model = blockModel(PRESETS_BML, {}, { baseTypeExpression: { kind: "named", fqn: "x.Catalog" } });
    await expect(new PresetsPreviewProvider(services).prepare(model)).rejects.toThrow(
      "com.acme.examples.BrickPresets does not name its target Block in its baseType.",
    );
  });

  it("fails when T does not compile", async () => {
    const { services } = setup((options) =>
      options.selector ? report({ success: false, diagnostics: [error("No block matches selector.", ROOT)] }) : compiledOutputs(options),
    );
    await expect(new PresetsPreviewProvider(services).prepare(presetsModel(), {} as never, preview as never)).rejects.toThrow(
      "Compiling com.acme.examples.Brick failed: No block matches selector. (project:3)",
    );
  });
});

describe("engine context", () => {
  beforeEach(() => mock.reset());

  it("reads compile output from memory, then the workspace", async () => {
    const { service } = setup();
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    mock.reset();
    mock.writeFile(`${ROOT}/node_modules/@machineblocks/core/lib/block.scad`, "module brick() {}\n");
    const read = compileOutputReader(service, () => true);
    expect(decode(await read(BRICK_SCAD))).toBe(BRICK_SOURCE);
    expect(decode(await read(`${ROOT}/node_modules/@machineblocks/core/lib/block.scad`))).toBe("module brick() {}\n");
    expect(await read(`${ROOT}/missing.scad`)).toBeUndefined();
  });

  it("does not read stale output files when persist is off", async () => {
    mock.writeFile(`${OUT}/Stale.scad`, "stale();\n");
    const { service } = setup();
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    expect(await compileOutputReader(service, () => false)(`${OUT}/Stale.scad`)).toBeUndefined();
    expect(decode(await compileOutputReader(service, () => true)(`${OUT}/Stale.scad`))).toBe("stale();\n");
  });

  it("propagates read errors other than a missing file", async () => {
    const { service } = setup();
    workspace.fs.readFile.mockRejectedValueOnce(new Error("permission denied"));
    await expect(compileOutputReader(service, () => true)(`${ROOT}/x.scad`)).rejects.toThrow("permission denied");
  });

  it("describes the report as compiled output without contents", () => {
    const compiled = report({ files: [output(BRICK_SCAD, BRICK_SOURCE)], customizer: { "com/acme/examples/Brick.scad": {} as never } });
    expect(compiledOutput(compiled)).toEqual({
      target: "machineblocks-v3-scad",
      rootDir: ROOT,
      outDir: `${ROOT}/scad`,
      files: [{ path: "com/acme/examples/Brick.scad", absolutePath: BRICK_SCAD, rootFile: false }],
      customizer: { "com/acme/examples/Brick.scad": {} },
    });
  });
});

describe("preset helpers", () => {
  it("reads T only from a named first type argument", () => {
    expect(presetTarget(presetsModel())).toBe("com.acme.examples.Brick");
    expect(presetTarget(blockModel(PRESETS_BML))).toBeUndefined();
    expect(
      presetTarget(
        blockModel(PRESETS_BML, {}, {
          baseTypeExpression: { kind: "named", fqn: "x", typeArguments: [{ kind: "genericParam", name: "T" }] },
        }),
      ),
    ).toBeUndefined();
  });
});

describe("provider messages", () => {
  it("attaches, records engine diagnostics, and forgets on detach", async () => {
    mock.reset();
    const { services, tracker, collection } = setup();
    const provider = new ModelPreviewProvider(services);
    await provider.prepare(blockModel(BRICK_BML), {} as never, preview as never);
    provider.onDidReceiveMessage({ type: "attach" }, preview as never);
    expect(tracker.all()[0]!.handle).toBe(preview);
    provider.onDidReceiveMessage(
      {
        type: "engineDiagnostics",
        engineId: "openscad-wasm",
        diagnostics: [{ severity: "warning", message: "w", file: BRICK_SCAD, line: 2 }],
      },
      preview as never,
    );
    expect(collection.get({ fsPath: BRICK_SCAD } as never)?.[0]?.source).toBe("openscad-wasm");
    provider.onDidReceiveMessage({ type: "unknown" }, preview as never);
    provider.onDidReceiveMessage({ type: "engineDiagnostics" }, preview as never);
    provider.onDidReceiveMessage({ type: "detach" }, preview as never);
    expect(tracker.all()).toEqual([]);
    expect(collection.entries.size).toBe(0);
  });
});
