import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BindingPlan } from "@machineblocks/render-target/customizer";
import { CompileService } from "../src/compile/compileService";
import { AddonDiagnostics } from "../src/compile/diagnostics";
import type { CompileOptions } from "../src/compile/types";
import { PreviewTracker } from "../src/preview/previewTracker";
import {
  ModelPreviewProvider,
  PresetsPreviewProvider,
  bindingPlanOf,
  generatedDefinition,
  parameterSetNames,
  presetTarget,
} from "../src/preview/providers";
import type { PreparedPresets } from "../src/shared/protocol";
import { MockDiagnosticCollection, Uri, mock, workspace } from "./mocks/vscode";
import { BLOCKS, OUT, ROOT, blockModel, error, fakeCompiler, output, report } from "./helpers";

const BRICK_BML = `${BLOCKS}/Brick.bml`;
const PRESETS_BML = `${BLOCKS}/BrickPresets.bml`;
const BRICK_SCAD = `${OUT}/Brick.scad`;
const BRICK_JSON = `${OUT}/Brick.json`;
const LIB = `${ROOT}/node_modules/@machineblocks/core/lib/block.scad`;
const PRESET_JSON = JSON.stringify({
  fileFormatVersion: "1",
  parameterSets: { "Brick 1x1": { size: "[1, 1, 3]" }, "Brick 2x2": { size: "[2, 2, 3]" } },
});

const BRICK_SCAD_SOURCE = "use <../../../../node_modules/@machineblocks/core/lib/block.scad>;\nbrick();\n";

function compiledOutputs(options: CompileOptions) {
  if (options.file === PRESETS_BML) {
    mock.writeFile(BRICK_JSON, PRESET_JSON);
    return report({ files: [output(BRICK_JSON, PRESET_JSON), output(`${OUT}/BrickPresets.json`, PRESET_JSON)] });
  }
  mock.writeFile(BRICK_SCAD, BRICK_SCAD_SOURCE);
  return report({ files: [output(BRICK_SCAD, BRICK_SCAD_SOURCE), output(`${BRICK_SCAD}.map`, "")] });
}

function setup(result: (options: CompileOptions) => ReturnType<typeof report> = compiledOutputs) {
  const compiler = fakeCompiler(result);
  const service = new CompileService(compiler);
  const tracker = new PreviewTracker();
  const collection = new MockDiagnosticCollection("machineblocks");
  const diagnostics = new AddonDiagnostics(collection as never);
  const services = { compiler: service, tracker, diagnostics, findRoot: async () => ROOT };
  return { compiler, service, tracker, collection, services };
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
  beforeEach(() => {
    mock.reset();
    mock.writeFile(LIB, "module brick() { cube(8); }\n");
  });

  it("compiles once when there is no report and collects the in-memory compile", async () => {
    const { compiler, services, tracker } = setup();
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML));
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: BRICK_BML, write: false }]);
    expect(prepared).toMatchObject({
      scadPath: BRICK_SCAD,
      blockName: "Brick",
      geometryRenderer: "openscad-wasm",
      missing: [],
      unresolved: [],
    });
    expect(prepared.source).toContain("brick();");
    expect(prepared.files.map((file) => file.content)).toEqual(["module brick() { cube(8); }\n"]);
    expect(Object.values(prepared.realPaths)).toContain(LIB);
    expect(tracker.all().map((t) => t.rendererId)).toEqual(["machineblocks.model"]);
  });

  it("uses the last report without compiling again", async () => {
    const { compiler, service, services } = setup();
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML));
    expect(compiler.calls).toHaveLength(1);
  });

  it("renders from memory even when persisted files are gone", async () => {
    const { compiler, service, services } = setup();
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    mock.reset();
    mock.writeFile(LIB, "module brick() { cube(8); }\n");
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML));
    expect(compiler.calls).toHaveLength(1);
    expect(prepared.source).toContain("brick();");
  });

  it("does not read stale output files when persist is off", async () => {
    mock.setConfiguration("machineblocks.persistCompileOutput", false);
    mock.writeFile(BRICK_SCAD, "stale();\n");
    const { compiler, services } = setup();
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML));
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: BRICK_BML, write: false }]);
    expect(prepared.source).toContain("brick();");
    expect(prepared.source).not.toContain("stale();");
  });

  it("refuses an unknown geometry renderer", async () => {
    mock.setConfiguration("machineblocks.renderer", "native-openscad");
    const { services } = setup();
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      'The geometry renderer "native-openscad" is not available.',
    );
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
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Compiling Brick.bml failed: Output path escapes the output directory. (Brick.bml:12) Second (Brick.bml:3) Third (Brick.bml:3) …and 1 more; see the Problems view.",
    );
  });

  it("shows the failure of the last save instead of an outdated model", async () => {
    const { service, services } = setup(() => report({ success: false, diagnostics: [] }));
    await service.compile({ rootDir: ROOT, file: BRICK_BML, owner: BRICK_BML });
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Compiling Brick.bml failed without an error message.",
    );
  });

  it("throws when the compile writes no .scad file", async () => {
    const { services } = setup(() => report({ files: [] }));
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Compiling Brick.bml produced no .scad file.",
    );
  });

  it("throws when the compile produces a .scad path without in-memory content", async () => {
    const { services } = setup(() => report({ files: [output(BRICK_SCAD)] }));
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Compiling Brick.bml produced no in-memory .scad content.",
    );
  });

  it("throws when used files are missing", async () => {
    mock.reset();
    const { services } = setup();
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Brick.scad uses files that do not exist: ../../../../node_modules/@machineblocks/core/lib/block.scad (Brick.scad:1).",
    );
  });

  it("throws when the file limit is exceeded", async () => {
    const { services } = setup((options) => {
      compiledOutputs(options);
      const source = Array.from({ length: 1001 }, (_, i) => `use <f${i}.scad>;`).join("\n");
      mock.writeFile(BRICK_SCAD, source);
      for (let i = 0; i < 1001; i++) mock.writeFile(`${OUT}/f${i}.scad`, "");
      return report({ files: [output(BRICK_SCAD, source)] });
    });
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      /Brick\.scad uses more than 1000 files; collection stopped at f\d+\.scad/,
    );
  });

  it("propagates read errors other than a missing file", async () => {
    const { services } = setup();
    workspace.fs.readFile.mockRejectedValueOnce(new Error("permission denied"));
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "permission denied",
    );
  });

  it("compiles generated files the .scad imports from the output directory", async () => {
    mock.setConfiguration("machineblocks.persistCompileOutput", false);
    const CONFIG = `${ROOT}/scad/com/acme/DefaultConfigSet.scad`;
    const PART = `${OUT}/Stud.scad`;
    const { compiler, services, tracker } = setup((options) => {
      if (options.selector === "com.acme.DefaultConfigSet") {
        mock.writeFile(CONFIG, "function config() = 1;\n");
        return report({ files: [output(CONFIG, "function config() = 1;\n")] });
      }
      if (options.selector === "com.acme.examples.Stud") {
        mock.writeFile(PART, "use <../DefaultConfigSet.scad>;\nmodule stud() {}\n");
        return report({ files: [output(PART, "use <../DefaultConfigSet.scad>;\nmodule stud() {}\n")] });
      }
      const source = "use <../DefaultConfigSet.scad>;\nuse <Stud.scad>;\nuse <./Stud.scad>;\nbrick();\n";
      mock.writeFile(BRICK_SCAD, source);
      return report({ files: [output(BRICK_SCAD, source)] });
    });
    const prepared = await new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML));
    expect(compiler.calls.map((call) => call.file ?? call.selector)).toEqual([
      BRICK_BML,
      "com.acme.DefaultConfigSet",
      "com.acme.examples.Stud",
    ]);
    expect(prepared.missing).toEqual([]);
    expect(Object.values(prepared.realPaths)).toEqual(expect.arrayContaining([CONFIG, PART]));
    expect(tracker.all()[0]!.jobs.map((job) => job.file ?? job.selector)).toEqual([
      BRICK_BML,
      "com.acme.DefaultConfigSet",
      "com.acme.examples.Stud",
    ]);
  });

  it("reports an import that compiling its definition does not produce", async () => {
    const { compiler, services } = setup((options) => {
      if (options.selector) {
        mock.writeFile(`${OUT}/Other.scad`, "");
        return report({ files: [output(`${OUT}/Other.scad`, "")] });
      }
      mock.writeFile(BRICK_SCAD, "use <Gone.scad>;\n");
      return report({ files: [output(BRICK_SCAD, "use <Gone.scad>;\n")] });
    });
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Brick.scad uses files that do not exist: Gone.scad (Brick.scad:1).",
    );
    expect(compiler.calls).toHaveLength(2);
  });

  it("fails with the compile error of an imported definition", async () => {
    const { services } = setup((options) => {
      if (options.selector) {
        return report({ success: false, diagnostics: [error("MB_CONFIG_SET_MISSING", ROOT)] });
      }
      mock.writeFile(BRICK_SCAD, "use <../DefaultConfigSet.scad>;\n");
      return report({ files: [output(BRICK_SCAD, "use <../DefaultConfigSet.scad>;\n")] });
    });
    await expect(new ModelPreviewProvider(services).prepare(blockModel(BRICK_BML))).rejects.toThrow(
      "Compiling com.acme.DefaultConfigSet failed: MB_CONFIG_SET_MISSING",
    );
  });

  it("maps only .scad files under the output directory to definitions", () => {
    const from = `${OUT}/Brick.scad`;
    const ref = (reference: string) => ({ from, reference, line: 1, column: 1 });
    expect(generatedDefinition(ref("../DefaultConfigSet.scad"), `${ROOT}/scad`)).toBe("com.acme.DefaultConfigSet");
    expect(generatedDefinition(ref("../../../../lib/block.scad"), `${ROOT}/scad`)).toBeUndefined();
    expect(generatedDefinition(ref("data.json"), `${ROOT}/scad`)).toBeUndefined();
    expect(generatedDefinition(ref("../../../"), `${ROOT}/scad`)).toBeUndefined();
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
    expect((await new ModelPreviewProvider(services).prepare(model)).blockName).toBe("Brick");
  });

  const sizeProperty = { kind: "property", name: "size", typeFqn: "acme.SizeXYZ", value: { kind: "literal", value: { x: 2 } } };
  const plan: BindingPlan = { version: 1, block: "com.acme.examples.Brick", path: "leaf", properties: [], variables: [] };

  it("adds the customizer from the typed model and the binding plan of the entry file", async () => {
    const { services } = setup((options) => {
      const compiled = compiledOutputs(options);
      return { ...compiled, customizer: { "com/acme/examples/Brick.scad": plan } };
    });
    const typedBlockModel = vi.fn(async () =>
      blockModel(BRICK_BML, { effectiveMembers: [sizeProperty] as never, typeDescriptions: {} }),
    );
    const prepared = await new ModelPreviewProvider({ ...services, typedBlockModel }).prepare(blockModel(BRICK_BML));
    expect(typedBlockModel).toHaveBeenCalledWith(Uri.file(BRICK_BML));
    expect(prepared.customizer).toEqual({
      blockFqn: "com.acme.examples.Brick",
      fields: [{ name: "size", typeFqn: "acme.SizeXYZ", value: { x: 2 } }],
      types: {},
      typesAvailable: true,
    });
    expect(prepared.bindingPlan).toEqual(plan);
    expect(prepared.presetCatalogs).toEqual([]);
  });

  it("adds the preset catalogs of the block and none when the search fails", async () => {
    const { services } = setup();
    const catalog = { fqn: "com.acme.examples.BrickPresets", uri: `file://${PRESETS_BML}`, presets: [] };
    const presetCatalogs = vi.fn(async () => [catalog]);
    const prepared = await new ModelPreviewProvider({ ...services, presetCatalogs }).prepare(blockModel(BRICK_BML));
    expect(presetCatalogs).toHaveBeenCalledWith("com.acme.examples.Brick");
    expect(prepared.presetCatalogs).toEqual([catalog]);
    const failing = await new ModelPreviewProvider({
      ...services,
      presetCatalogs: async () => {
        throw new Error("no server");
      },
    }).prepare(blockModel(BRICK_BML));
    expect(failing.presetCatalogs).toEqual([]);
  });

  it("falls back to the given model when the typed model is missing or fails", async () => {
    const { services } = setup();
    const given = blockModel(BRICK_BML, { effectiveMembers: [sizeProperty] as never });
    const missing = await new ModelPreviewProvider({ ...services, typedBlockModel: async () => blockModel(BRICK_BML) }).prepare(given);
    expect(missing.customizer).toMatchObject({ fields: [{ name: "size" }], typesAvailable: false });
    expect(missing.bindingPlan).toBeUndefined();
    const failing = await new ModelPreviewProvider({
      ...services,
      typedBlockModel: async () => {
        throw new Error("no server");
      },
    }).prepare(given);
    expect(failing.customizer?.fields).toHaveLength(1);
    expect((await new ModelPreviewProvider(services).prepare(given)).customizer?.fields).toHaveLength(1);
  });

  it("finds binding plans by the entry's report path", () => {
    const compiled = report({ files: [output(BRICK_SCAD)], customizer: { "com/acme/examples/Brick.scad": plan } });
    expect(bindingPlanOf(compiled, BRICK_SCAD)).toEqual(plan);
    expect(bindingPlanOf(compiled, `${OUT}/Plate.scad`)).toBeUndefined();
    expect(bindingPlanOf(report({ files: [output(BRICK_SCAD)] }), BRICK_SCAD)).toBeUndefined();
  });
});

describe("PresetsPreviewProvider.prepare", () => {
  beforeEach(() => {
    mock.reset();
    mock.writeFile(LIB, "module brick() { cube(8); }\n");
  });

  it("renders T with the catalog's compiled preset file", async () => {
    const { compiler, services, tracker } = setup();
    const prepared = (await new PresetsPreviewProvider(services).prepare(presetsModel())) as PreparedPresets;
    expect(compiler.calls).toEqual([
      { rootDir: ROOT, selector: "com.acme.examples.Brick", write: false },
      { rootDir: ROOT, file: PRESETS_BML, write: false },
    ]);
    expect(prepared).toMatchObject({
      scadPath: BRICK_SCAD,
      blockName: "Brick",
      targetFqn: "com.acme.examples.Brick",
      presetFilePath: BRICK_JSON,
      presetFile: PRESET_JSON,
      parameterSets: ["Brick 1x1", "Brick 2x2"],
    });
    expect(tracker.all()[0]!.jobs.map((job) => job.selector ?? job.file)).toEqual([
      PRESETS_BML,
      "com.acme.examples.Brick",
    ]);
  });

  it("falls back to the catalog's first .json when none lies next to T", async () => {
    const { services } = setup((options) => {
      if (options.file === PRESETS_BML) {
        mock.writeFile(`${OUT}/Other.json`, PRESET_JSON);
        return report({ files: [output(`${OUT}/Other.json`, PRESET_JSON)] });
      }
      return compiledOutputs(options);
    });
    const prepared = (await new PresetsPreviewProvider(services).prepare(presetsModel())) as PreparedPresets;
    expect(prepared.presetFilePath).toBe(`${OUT}/Other.json`);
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
    await expect(new PresetsPreviewProvider(services).prepare(presetsModel())).rejects.toThrow(
      "Compiling com.acme.examples.Brick failed: No block matches selector. (project:3)",
    );
  });

  it("reads the preset file from memory when persist is off", async () => {
    mock.setConfiguration("machineblocks.persistCompileOutput", false);
    const { services } = setup();
    const prepared = (await new PresetsPreviewProvider(services).prepare(presetsModel())) as PreparedPresets;
    expect(prepared.presetFile).toBe(PRESET_JSON);
  });

  it("fails when the preset file next to T is not in memory", async () => {
    const { services } = setup((options) => {
      if (options.file === PRESETS_BML) {
        return report({
          files: [output(`${OUT}/Other.json`, PRESET_JSON), output(BRICK_JSON)],
        });
      }
      return compiledOutputs(options);
    });
    await expect(new PresetsPreviewProvider(services).prepare(presetsModel())).rejects.toThrow(
      "The compiled preset file Brick.json is not in memory.",
    );
  });

  it("fails when the compile produces a preset path without in-memory content", async () => {
    const { services } = setup((options) => {
      if (options.file === PRESETS_BML) {
        return report({ files: [output(BRICK_JSON)] });
      }
      return compiledOutputs(options);
    });
    await expect(new PresetsPreviewProvider(services).prepare(presetsModel())).rejects.toThrow(
      "Compiling BrickPresets.bml produced no in-memory .json content.",
    );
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

  it("validates the parameter file", () => {
    expect(parameterSetNames(PRESET_JSON, "/a/Brick.json")).toEqual(["Brick 1x1", "Brick 2x2"]);
    expect(() => parameterSetNames("{", "/a/Brick.json")).toThrow("Brick.json is not valid JSON");
    expect(() => parameterSetNames("{}", "/a/Brick.json")).toThrow("Brick.json has no parameterSets.");
    expect(() => parameterSetNames('{"parameterSets":[]}', "/a/Brick.json")).toThrow("has no parameterSets");
    expect(() => parameterSetNames('{"parameterSets":{}}', "/a/Brick.json")).toThrow("defines no parameter sets.");
  });
});

describe("provider messages", () => {
  it("attaches, records OpenSCAD diagnostics, and forgets on detach", async () => {
    mock.reset();
    mock.writeFile(LIB, "module brick() {}\n");
    const { services, tracker, collection } = setup();
    const provider = new ModelPreviewProvider(services);
    await provider.prepare(blockModel(BRICK_BML));
    const handle = {
      uri: Uri.file(BRICK_BML),
      rendererId: "machineblocks.model",
      postMessage: vi.fn(async () => true),
      refresh: vi.fn(async () => {}),
    };
    provider.onDidReceiveMessage({ type: "attach" }, handle as never);
    expect(tracker.all()[0]!.handle).toBe(handle);
    provider.onDidReceiveMessage(
      { type: "scadDiagnostics", diagnostics: [{ severity: "warning", message: "w", file: BRICK_SCAD, line: 2 }] },
      handle as never,
    );
    expect(collection.get({ fsPath: BRICK_SCAD } as never)).toHaveLength(1);
    provider.onDidReceiveMessage({ type: "unknown" }, handle as never);
    provider.onDidReceiveMessage({ type: "scadDiagnostics" }, handle as never);
    provider.onDidReceiveMessage({ type: "detach" }, handle as never);
    expect(tracker.all()).toEqual([]);
    expect(collection.entries.size).toBe(0);
  });
});
