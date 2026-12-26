import * as path from "node:path";
import { Uri, type CancellationToken } from "vscode";
import type { CompiledOutput, EngineHostContext } from "@machineblocks/geometry-engine";
import type { BlockModel, PreviewHandle, PreviewHostProvider } from "../blockmlApi";
import type { CompileJob, CompileService } from "../compile/compileService";
import type { AddonDiagnostics } from "../compile/diagnostics";
import type { CompileReport } from "../compile/types";
import type { GeometryEngines, LoadedEngine } from "../engine/geometryEngines";
import { findProjectRoot } from "../project";
import {
  MODEL_RENDERER_ID,
  PRESETS_RENDERER_ID,
  isWebviewToHostMessage,
  type PreparedEngine,
  type PreparedModel,
  type PreparedPresets,
} from "../shared/protocol";
import type { PresetCatalog } from "../shared/customizer";
import { customizerModel } from "./customizerModel";
import { compileOutputReader } from "./engineContext";
import { compileFailureMessage } from "./errors";
import type { PreviewTracker } from "./previewTracker";

export interface ProviderServices {
  compiler: CompileService;
  tracker: PreviewTracker;
  diagnostics: AddonDiagnostics;
  engines: Pick<GeometryEngines, "current" | "resourceRoots">;
  findRoot?: (filePath: string) => Promise<string | undefined>;
  /** The block model with type descriptions, for the customizer. */
  typedBlockModel?: (uri: Uri) => Promise<BlockModel | undefined>;
  /** Preset catalogs whose target is exactly the block, for the customizer. */
  presetCatalogs?: (blockFqn: string) => Promise<PresetCatalog[]>;
}

function shortName(fqn: string): string {
  return fqn.slice(fqn.lastIndexOf(".") + 1);
}

/** Last successful in-memory report of a job, compiling once when memory lacks its output. */
async function ensureOutput(services: ProviderServices, job: CompileJob, subject: string): Promise<CompileReport> {
  const { compiler } = services;
  let report = compiler.lastReport(job);
  if (report && !report.success) {
    throw new Error(compileFailureMessage(subject, report));
  }
  if (!report || report.files.some((file) => !file.rootFile && compiler.content(file.absolutePath) === undefined)) {
    report = (await compiler.compile(job)).report;
    if (!report.success) {
      throw new Error(compileFailureMessage(subject, report));
    }
  }
  return report;
}

/** The report as the engine contract describes compiled output. */
export function compiledOutput(report: CompileReport): CompiledOutput {
  const output: CompiledOutput = {
    target: report.target,
    rootDir: report.rootDir,
    files: report.files.map(({ path: reportPath, absolutePath, rootFile }) => ({ path: reportPath, absolutePath, rootFile })),
  };
  if (report.outDir !== undefined) {
    output.outDir = report.outDir;
  }
  if (report.customizer !== undefined) {
    output.customizer = report.customizer;
  }
  return output;
}

function checkTarget(engine: LoadedEngine, report: CompileReport): void {
  if (report.target !== engine.manifest.compileTarget) {
    throw new Error(
      `The geometry engine ${engine.displayName} reads ${engine.manifest.compileTarget} output, but MachineBlocks compiled ${report.target}.`,
    );
  }
}

/** Waits for both; a compile failure is reported before an engine failure. */
async function compiledWithEngine<T>(
  engine: Promise<LoadedEngine>,
  compile: Promise<T>,
): Promise<[LoadedEngine, T]> {
  const [loaded, compiled] = await Promise.allSettled([engine, compile]);
  if (compiled.status === "rejected") {
    throw compiled.reason;
  }
  if (loaded.status === "rejected") {
    throw loaded.reason;
  }
  return [loaded.value, compiled.value];
}

function preparedEngine(engine: LoadedEngine, preview: PreviewHandle | undefined): PreparedEngine {
  const asWebviewUri = preview?.asWebviewUri?.bind(preview);
  if (!asWebviewUri) {
    throw new Error("The MachineBlocks preview needs BlockML extension 1.0.5 or newer to load its geometry engine.");
  }
  const baseUrl = asWebviewUri(Uri.file(engine.root)).toString();
  return {
    id: engine.id,
    displayName: engine.displayName,
    version: engine.version,
    script: asWebviewUri(Uri.file(engine.webviewFile)).toString(),
    baseUrl: baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`,
  };
}

abstract class MachineBlocksProvider implements PreviewHostProvider {
  constructor(
    protected readonly services: ProviderServices,
    readonly rendererId: string,
  ) {}

  abstract prepare(model: BlockModel, token: CancellationToken, preview?: PreviewHandle): Promise<PreparedModel>;

  localResourceRoots(): Uri[] {
    return this.services.engines.resourceRoots().map((root) => Uri.file(root));
  }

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

  /** Engine context whose definition compiles become jobs of the preview. */
  protected engineContext(rootDir: string, owner: string, jobs: CompileJob[]): EngineHostContext {
    return {
      readFile: compileOutputReader(this.services.compiler),
      compileDefinition: async (fqn) => {
        const job: CompileJob = { rootDir, selector: fqn, owner };
        jobs.push(job);
        return compiledOutput(await ensureOutput(this.services, job, fqn));
      },
    };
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
        this.services.diagnostics.clearEngineDiagnostics(preview.uri.toString());
        break;
      case "engineDiagnostics":
        this.services.diagnostics.setEngineDiagnostics(
          preview.uri.toString(),
          message.engineId,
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

  async prepare(model: BlockModel, _token?: CancellationToken, preview?: PreviewHandle): Promise<PreparedModel> {
    const { uri, filePath, rootDir, fqn } = await this.context(model);
    const jobs: CompileJob[] = [{ rootDir, file: filePath, owner: filePath }];
    this.services.tracker.track(uri, this.rendererId, jobs);
    const [engine, report] = await compiledWithEngine(
      this.services.engines.current(),
      ensureOutput(this.services, jobs[0]!, path.basename(filePath)),
    );
    checkTarget(engine, report);
    const webview = preparedEngine(engine, preview);
    const geometry = await engine.host.prepareModel(compiledOutput(report), this.engineContext(rootDir, filePath, jobs));
    const [typed, presetCatalogs] = await Promise.all([this.typedModel(uri, model), this.catalogs(fqn)]);
    const prepared: PreparedModel = {
      engine: webview,
      payload: geometry.payload,
      warnings: geometry.warnings,
      blockName: shortName(fqn),
      customizer: customizerModel(typed, fqn),
      presetCatalogs,
    };
    if (geometry.customization) {
      prepared.customization = geometry.customization;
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

/** machineblocks.presets: the target T of a BlockPresets(T) catalog with its parameter sets. */
export class PresetsPreviewProvider extends MachineBlocksProvider {
  constructor(services: ProviderServices) {
    super(services, PRESETS_RENDERER_ID);
  }

  async prepare(model: BlockModel, _token?: CancellationToken, preview?: PreviewHandle): Promise<PreparedPresets> {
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
    const [engine, [target, catalog]] = await compiledWithEngine(
      this.services.engines.current(),
      (async (): Promise<[CompileReport, CompileReport]> => [
        await ensureOutput(this.services, targetJob, targetFqn),
        await ensureOutput(this.services, catalogJob, path.basename(filePath)),
      ])(),
    );
    checkTarget(engine, target);
    const webview = preparedEngine(engine, preview);
    const geometry = await engine.host.preparePresets(
      compiledOutput(target),
      compiledOutput(catalog),
      this.engineContext(rootDir, filePath, jobs),
    );
    return {
      engine: webview,
      payload: geometry.payload,
      warnings: geometry.warnings,
      blockName: shortName(targetFqn),
      targetFqn,
      parameterSets: geometry.parameterSets,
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
