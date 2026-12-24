import { Uri, workspace, type Disposable, type TextDocument } from "vscode";
import type { BlockInfo, BlockmlExtensionApi } from "./blockmlApi";
import { jobKey, type CompileJob, type CompileService } from "./compile/compileService";
import type { PreviewTracker } from "./preview/previewTracker";
import { findProjectRoot } from "./project";

export const COMPILE_ON_SAVE_SETTING = "machineblocks.compileOnSave";
export const RENDERABLE_BASE_TYPES: readonly string[] = [
  "com.machineblocks.bml.core.Block",
  "com.machineblocks.bml.core.Set",
];

export function isRenderable(info: BlockInfo | undefined): boolean {
  return (
    info?.status === "ok" &&
    info.baseTypeChain.some((type) => RENDERABLE_BASE_TYPES.includes(type))
  );
}

function enabled(): boolean {
  return workspace.getConfiguration("machineblocks").get<boolean>("compileOnSave", true);
}

/** Compiles renderable BML files on save and refreshes the previews that depend on them. */
export class CompileOnSave implements Disposable {
  private readonly subscription: Disposable;

  constructor(
    private readonly api: BlockmlExtensionApi,
    private readonly compiler: CompileService,
    private readonly tracker: PreviewTracker,
    private readonly findRoot: (filePath: string) => Promise<string | undefined> = findProjectRoot,
  ) {
    this.subscription = workspace.onDidSaveTextDocument((document) => void this.onSave(document));
  }

  async onSave(document: TextDocument): Promise<void> {
    if (document.languageId !== "bml" || document.uri.scheme !== "file" || !enabled()) {
      return;
    }
    const info = await this.api.getBlockInfo(document.uri);
    if (!isRenderable(info)) {
      return;
    }
    const filePath = document.uri.fsPath;
    const rootDir = await this.findRoot(filePath);
    if (!rootDir) {
      return;
    }
    const saved: CompileJob = { rootDir, file: filePath, owner: filePath };
    await this.compiler.compile(saved);
    await this.refresh(document.uri);
    await this.recompileDependents(document.uri, jobKey(saved));
  }

  private async recompileDependents(savedUri: Uri, savedKey: string): Promise<void> {
    const done = new Set([savedKey]);
    for (const tracked of this.tracker.all()) {
      if (tracked.uri.toString() === savedUri.toString()) {
        continue;
      }
      for (const job of tracked.jobs) {
        const key = jobKey(job);
        if (!done.has(key)) {
          done.add(key);
          await this.compiler.compile(job);
        }
      }
      await this.refresh(tracked.uri);
    }
  }

  private async refresh(uri: Uri): Promise<void> {
    const forgetUnseen = this.tracker.beginRefresh(uri);
    await this.api.refreshPreviews(uri);
    forgetUnseen();
  }

  dispose(): void {
    this.subscription.dispose();
  }
}
