import * as path from "node:path";
import {
  extensions,
  languages,
  window,
  workspace,
  type ExtensionContext,
  type Uri,
} from "vscode";
import type { BlockmlExtensionApi, SupportedApiVersion } from "./blockmlApi";
import { CompileService } from "./compile/compileService";
import { AddonDiagnostics, DIAGNOSTIC_COLLECTION } from "./compile/diagnostics";
import type { Compiler } from "./compile/types";
import { WorkerCompiler } from "./compile/workerCompiler";
import { CompileOnSave } from "./compileOnSave";
import {
  ENGINE_STORAGE_DIRECTORY,
  ENGINE_UPDATE_CHECK_STATE_KEY,
  GeometryEngines,
  type GeometryEnginesOptions,
} from "./engine/geometryEngines";
import { findPresetCatalogs } from "./preview/presetCatalogs";
import { PreviewTracker } from "./preview/previewTracker";
import { ModelPreviewProvider, PresetsPreviewProvider } from "./preview/providers";
import {
  GEOMETRY_ENGINE_PATH_SETTING,
  GEOMETRY_ENGINE_SETTING,
  PERSIST_COMPILE_OUTPUT_SETTING,
  persistCompileOutput,
} from "./settings";
import { ProjectCommands, type RunCli } from "./projectCommands";
import { MODEL_RENDERER_ID, PRESETS_RENDERER_ID } from "./shared/protocol";

export const BLOCKML_EXTENSION_ID = "blockml.blockml";
const SUPPORTED_API_VERSION: SupportedApiVersion = 1;

export interface ActivateOptions {
  createCompiler?: (log: (line: string) => void) => Compiler;
  engineOptions?: Omit<GeometryEnginesOptions, "storageDir" | "log">;
  runCli?: RunCli;
}

export async function activate(context: ExtensionContext, options: ActivateOptions = {}): Promise<void> {
  const output = window.createOutputChannel("MachineBlocks");
  context.subscriptions.push(output);
  const log = (line: string) => output.appendLine(`[${new Date().toISOString()}] ${line}`);

  const projectCommands = new ProjectCommands({
    extensionPath: context.extensionPath,
    log,
    showOutput: () => output.show(),
    runCli: options.runCli,
  });
  context.subscriptions.push(...projectCommands.register());

  const blockml = extensions.getExtension<BlockmlExtensionApi>(BLOCKML_EXTENSION_ID);
  if (!blockml) {
    void window.showErrorMessage("MachineBlocks needs the BlockML extension (blockml.blockml).");
    return;
  }
  const api = await blockml.activate();
  if (api?.apiVersion !== SUPPORTED_API_VERSION) {
    void window.showErrorMessage(
      `MachineBlocks supports BlockML preview API version ${SUPPORTED_API_VERSION}; the installed BlockML extension provides ${String(api?.apiVersion)}.`,
    );
    return;
  }

  const compiler = new CompileService(
    options.createCompiler?.(log) ??
      new WorkerCompiler(path.join(context.extensionPath, "out", "compileWorker.js"), (job, totalMs, workerMs) =>
        log(
          `compile ${job.file ?? job.selector}: ${totalMs.toFixed(0)} ms (in worker ${workerMs.toFixed(0)} ms)`,
        ),
      ),
  );
  const diagnostics = new AddonDiagnostics(languages.createDiagnosticCollection(DIAGNOSTIC_COLLECTION));
  const tracker = new PreviewTracker();
  const engines = new GeometryEngines({
    ...options.engineOptions,
    storageDir: path.join(context.globalStorageUri.fsPath, ENGINE_STORAGE_DIRECTORY),
    updateChecks: options.engineOptions?.updateChecks ?? {
      get: (engineId) => context.globalState.get<number>(`${ENGINE_UPDATE_CHECK_STATE_KEY}.${engineId}`),
      set: (engineId, at) => context.globalState.update(`${ENGINE_UPDATE_CHECK_STATE_KEY}.${engineId}`, at),
    },
    log,
  });
  engines.prefetch();
  const services = {
    compiler,
    tracker,
    diagnostics,
    engines,
    typedBlockModel: (uri: Uri) => api.getBlockModel(uri, { includeTypeDescriptions: true }),
    presetCatalogs: (blockFqn: string) => findPresetCatalogs(api, blockFqn),
  };

  context.subscriptions.push(
    compiler,
    diagnostics,
    compiler.onDidCompile((outcome) => {
      diagnostics.setCompileOutcome(outcome);
      const errors = outcome.report.diagnostics.filter((d) => d.severity === "error").length;
      log(`${outcome.report.success ? "compiled" : "failed"} ${outcome.job.file ?? outcome.job.selector} (${errors} errors)`);
    }),
    new CompileOnSave(api, compiler, tracker),
    api.registerPreviewProvider(MODEL_RENDERER_ID, new ModelPreviewProvider(services)),
    api.registerPreviewProvider(PRESETS_RENDERER_ID, new PresetsPreviewProvider(services)),
    workspace.onDidChangeConfiguration((event) => {
      const engineChanged =
        event.affectsConfiguration(GEOMETRY_ENGINE_SETTING) || event.affectsConfiguration(GEOMETRY_ENGINE_PATH_SETTING);
      const persistChanged = event.affectsConfiguration(PERSIST_COMPILE_OUTPUT_SETTING);
      if (!engineChanged && !persistChanged) {
        return;
      }
      void (async () => {
        if (engineChanged) {
          engines.reset();
          engines.prefetch();
        }
        if (persistChanged && persistCompileOutput()) {
          await compiler.persistMemory();
        }
        await api.refreshPreviews();
      })();
    }),
  );
}

export function deactivate(): void {}
