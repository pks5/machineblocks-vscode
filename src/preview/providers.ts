import * as path from "node:path";
import { Uri, type CancellationToken } from "vscode";
import type { BlockModel, PreviewHandle, PreviewHostProvider } from "../blockmlApi";
import type { CompileJob, CompileService } from "../compile/compileService";
import { outputFile } from "../compile/compileService";
import type { AddonDiagnostics } from "../compile/diagnostics";
import type { CompileReport } from "../compile/types";
import { findProjectRoot } from "../project";
import { isAvailableRenderer, selectedRenderer } from "../settings";
import {
  MODEL_RENDERER_ID,
  PRESETS_RENDERER_ID,
  isWebviewToHostMessage,
  type PreparedModel,
  type PreparedPresets,
} from "../shared/protocol";
import type { CollectedScad, ScadReference } from "@machineblocks/scad-renderer";
import type { BindingPlan } from "@machineblocks/render-target/customizer";
import type { PresetCatalog } from "../shared/customizer";
import { customizerModel } from "./customizerModel";
import { compileFailureMessage } from "./errors";
import { withLibraryAssets } from "./libraryAssets";
import type { PreviewTracker } from "./previewTracker";
import { assertRenderable, collectScad, compileOutputReader } from "./scadFiles";

export interface ProviderServices {
  compiler: CompileService;
  tracker: PreviewTracker;
  diagnostics: AddonDiagnostics;
  findRoot?: (filePath: string) => Promise<string | undefined>;
  /** The block model with type descriptions, for the customizer. */
  typedBlockModel?: (uri: Uri) => Promise<BlockModel | undefined>;
  /** Preset catalogs whose target is exactly the block, for the customizer. */
  presetCatalogs?: (blockFqn: string) => Promise<PresetCatalog[]>;
}

function shortName(fqn: string): string {
  return fqn.slice(fqn.lastIndexOf(".") + 1);
}

function geometryRenderer(): string {
  const renderer = selectedRenderer();
  if (!isAvailableRenderer(renderer)) {
    throw new Error(
      `The geometry renderer "${renderer}" is not available. OpenSCAD WASM (openscad-wasm) is the reference renderer.`,
    );
  }
  return renderer;
}

/** Last successful in-memory output of a job, compiling once when memory has none. */
async function ensureOutput(
  services: ProviderServices,
  job: CompileJob,
  extension: string,
  subject: string,
): Promise<{ path: string; report: CompileReport }> {
  let report = services.compiler.lastReport(job);
  let file = outputFile(report, extension);
  if (report && !report.success) {
    throw new Error(compileFailureMessage(subject, report));
  }
  if (!report || !file || services.compiler.content(file) === undefined) {
    report = (await services.compiler.compile(job)).report;
    if (!report.success) {
      throw new Error(compileFailureMessage(subject, report));
    }
    file = outputFile(report, extension);
  }
  if (!file) {
    throw new Error(`Compiling ${subject} produced no ${extension} file.`);
  }
  if (services.compiler.content(file) === undefined) {
    throw new Error(`Compiling ${subject} produced no in-memory ${extension} content.`);
  }
  return { path: file, report };
}

/**
 * FQN of the definition whose generated file a reference names, when that file lies under the
 * output directory: the render target writes each definition at its FQN path there.
 */
export function generatedDefinition(reference: ScadReference, outDir: string): string | undefined {
  const target = path.resolve(path.dirname(reference.from), reference.reference);
  const relative = path.relative(path.resolve(outDir), target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !relative.endsWith(".scad")) {
    return undefined;
  }
  return relative.slice(0, -".scad".length).split(path.sep).join(".");
}

/**
 * Collects a compiled entry file from memory. Generated files it imports that are missing under
 * the output directory are compiled by FQN and added to `jobs`, until none is missing.
 */
async function collectWithImports(
  services: ProviderServices,
  scad: { path: string; report: CompileReport },
  owner: string,
  jobs: CompileJob[],
): Promise<CollectedScad> {
  const attempted = new Set<string>();
  const outDir = scad.report.outDir;
  const readFile = compileOutputReader(services.compiler);
  for (;;) {
    const collected = await collectScad(scad.path, readFile);
    const pending = collected.limitExceeded || !outDir
      ? []
      : collected.missing
          .map((reference) => generatedDefinition(reference, outDir))
          .filter((fqn): fqn is string => fqn !== undefined && !attempted.has(fqn));
    if (pending.length === 0) {
      return withLibraryAssets(assertRenderable(scad.path, collected));
    }
    for (const fqn of new Set(pending)) {
      attempted.add(fqn);
      const job: CompileJob = { rootDir: scad.report.rootDir, selector: fqn, owner };
      jobs.push(job);
      await ensureOutput(services, job, ".scad", fqn);
    }
  }
}

function presetText(services: ProviderServices, presetFilePath: string): string {
  const memory = services.compiler.content(presetFilePath);
  if (memory === undefined) {
    throw new Error(`The compiled preset file ${path.basename(presetFilePath)} is not in memory.`);
  }
  return memory;
}

abstract class MachineBlocksProvider implements PreviewHostProvider {
  constructor(
    protected readonly services: ProviderServices,
    readonly rendererId: string,
  ) {}

  abstract prepare(model: BlockModel, token: CancellationToken): Promise<PreparedModel>;

  protected async context(model: BlockModel) {
    const uri = Uri.parse(model.uri);
    const filePath = uri.fsPath;
    const rootDir = await (this.services.findRoot ?? findProjectRoot)(filePath);
    if (!rootDir) {
      throw new Error(
        `${path.basename(filePath)} is not inside a MachineBlocks project: no package.json with blockml.library was found above it.`,
      );
    }
    const fqn = model.info.fqn ?? model.document?.block.type ?? path.basename(filePath, ".bml");
    return { uri, filePath, rootDir, fqn };
  }

  onDidReceiveMessage(message: unknown, preview: PreviewHandle): void {
    if (!isWebviewToHostMessage(message)) {
      return;
    }
    switch (message.type) {
      case "attach":
        this.services.tracker.attach(preview);
        break;
      case "detach":
        this.services.tracker.forget(preview.uri, preview.rendererId);
        this.services.diagnostics.clearScadDiagnostics(preview.uri.toString());
        break;
      case "scadDiagnostics":
        this.services.diagnostics.setScadDiagnostics(
          preview.uri.toString(),
          message.diagnostics,
          preview.uri.fsPath,
        );
        break;
    }
  }
}

/** machineblocks.model: the in-memory compile of a Block or Set. */
export class ModelPreviewProvider extends MachineBlocksProvider {
  constructor(services: ProviderServices) {
    super(services, MODEL_RENDERER_ID);
  }

  async prepare(model: BlockModel): Promise<PreparedModel> {
    const renderer = geometryRenderer();
    const { uri, filePath, rootDir, fqn } = await this.context(model);
    const jobs: CompileJob[] = [{ rootDir, file: filePath, owner: filePath }];
    this.services.tracker.track(uri, this.rendererId, jobs);
    const scad = await ensureOutput(this.services, jobs[0]!, ".scad", path.basename(filePath));
    const collected = await collectWithImports(this.services, scad, filePath, jobs);
    const [typed, presetCatalogs] = await Promise.all([this.typedModel(uri, model), this.catalogs(fqn)]);
    const prepared: PreparedModel = {
      ...collected,
      scadPath: scad.path,
      blockName: shortName(fqn),
      geometryRenderer: renderer,
      customizer: customizerModel(typed, fqn),
      presetCatalogs,
    };
    const bindingPlan = bindingPlanOf(scad.report, scad.path);
    if (bindingPlan) {
      prepared.bindingPlan = bindingPlan;
    }
    return prepared;
  }

  /** The model with type descriptions; the given model when the BlockML extension has none. */
  private async typedModel(uri: Uri, model: BlockModel): Promise<BlockModel> {
    try {
      const typed = await this.services.typedBlockModel?.(uri);
      return typed?.effectiveMembers ? typed : model;
    } catch {
      return model;
    }
  }

  /** No catalogs when the BlockML extension cannot search types or the search fails. */
  private async catalogs(fqn: string): Promise<PresetCatalog[]> {
    try {
      return (await this.services.presetCatalogs?.(fqn)) ?? [];
    } catch {
      return [];
    }
  }
}

/** Binding plan of a compiled entry file, keyed in the report by the entry's report path. */
export function bindingPlanOf(report: CompileReport, entryPath: string): BindingPlan | undefined {
  const entry = report.files.find((file) => path.resolve(file.absolutePath) === path.resolve(entryPath));
  return entry ? report.customizer?.[entry.path] : undefined;
}

/** machineblocks.presets: the target T of a BlockPresets(T) catalog with its parameter sets. */
export class PresetsPreviewProvider extends MachineBlocksProvider {
  constructor(services: ProviderServices) {
    super(services, PRESETS_RENDERER_ID);
  }

  async prepare(model: BlockModel): Promise<PreparedPresets> {
    const renderer = geometryRenderer();
    const { uri, filePath, rootDir, fqn } = await this.context(model);
    const targetFqn = presetTarget(model);
    if (!targetFqn) {
      throw new Error(
        `${fqn} does not name its target Block in its baseType. The preset preview needs BlockPresets(T) with T written directly, for example core:BlockPresets(examples:Brick).`,
      );
    }
    const catalogJob: CompileJob = { rootDir, file: filePath, owner: filePath };
    const targetJob: CompileJob = { rootDir, selector: targetFqn, owner: filePath };
    const jobs = [catalogJob, targetJob];
    this.services.tracker.track(uri, this.rendererId, jobs);

    const target = await ensureOutput(this.services, targetJob, ".scad", targetFqn);
    const catalog = await ensureOutput(this.services, catalogJob, ".json", path.basename(filePath));
    const presetFilePath = presetFileOf(catalog.report, target.path) ?? catalog.path;
    const presetFile = presetText(this.services, presetFilePath);
    const parameterSets = parameterSetNames(presetFile, presetFilePath);
    const collected = await collectWithImports(this.services, target, filePath, jobs);
    return {
      ...collected,
      scadPath: target.path,
      blockName: shortName(targetFqn),
      geometryRenderer: renderer,
      targetFqn,
      presetFile,
      presetFilePath,
      parameterSets,
    };
  }
}

/** T of BlockPresets(T), read from the authored baseType expression. */
export function presetTarget(model: BlockModel): string | undefined {
  const expression = model.document?.block.baseTypeExpression;
  if (expression?.kind !== "named") {
    return undefined;
  }
  const argument = expression.typeArguments?.[0];
  return argument?.kind === "named" ? argument.fqn : undefined;
}

/** The catalog writes its .json at the path of T, next to T's .scad. */
function presetFileOf(report: CompileReport, targetScad: string): string | undefined {
  const expected = path.resolve(targetScad.replace(/\.scad$/, ".json"));
  return report.files.find((file) => path.resolve(file.absolutePath) === expected)?.absolutePath;
}

export function parameterSetNames(text: string, file: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${(error as Error).message}`);
  }
  const sets = (parsed as { parameterSets?: unknown })?.parameterSets;
  if (!sets || typeof sets !== "object" || Array.isArray(sets)) {
    throw new Error(`${path.basename(file)} has no parameterSets.`);
  }
  const names = Object.keys(sets);
  if (names.length === 0) {
    throw new Error(`${path.basename(file)} defines no parameter sets.`);
  }
  return names;
}
