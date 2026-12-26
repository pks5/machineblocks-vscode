import type { Diagnostic as ScadDiagnostic, MeshModel, ScadFile } from "@machineblocks/scad-renderer";
import type { PreviewRenderContext } from "../blockmlApi";
import type { WebviewToHostMessage } from "../shared/protocol";
import type { StoredCustomizer } from "./customizer/values";
import { runExport, type RenderedModel } from "./exportActions";

/** Renderer state kept by the BlockML preview across reloads. */
export interface PersistedState {
  presetName?: string;
  customizer?: StoredCustomizer;
}

/** Binary file contents as Uint8Array; webview messages may deliver them as other buffer types. */
export function receivedFiles(files: readonly { path: string; content: unknown }[]): ScadFile[] {
  return files.map(({ path, content }) => {
    if (typeof content === "string" || content instanceof Uint8Array) {
      return { path, content };
    }
    if (content instanceof ArrayBuffer) {
      return { path, content: new Uint8Array(content) };
    }
    if (ArrayBuffer.isView(content)) {
      return { path, content: new Uint8Array(content.buffer, content.byteOffset, content.byteLength) };
    }
    throw new Error(`Unsupported content of ${path}.`);
  });
}

/** Choose the stored preset when it still exists, otherwise the first one. */
export function choosePreset(parameterSets: readonly string[], stored: string | undefined): string | undefined {
  return stored !== undefined && parameterSets.includes(stored) ? stored : parameterSets[0];
}

/**
 * Webview state that outlives React renders: the last rendered model, the current selection,
 * and the link to the BlockML preview context. One controller per preview page.
 */
export class PreviewController {
  blockName = "model";
  presetName: string | undefined;
  /** Key of the customizer values the preview currently asks for. */
  definesKey: string | undefined;
  private rendered: RenderedModel | undefined;
  private rendering = false;
  private startedPreset: string | undefined;
  private startedDefines: string | undefined;
  private notice: string | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly context: PreviewRenderContext) {}

  storedPreset(): string | undefined {
    return this.context.getState<PersistedState>()?.presetName;
  }

  selectPreset(presetName: string): void {
    this.presetName = presetName;
    this.context.setState({ ...(this.context.getState<PersistedState>() ?? {}), presetName });
  }

  storedCustomizer(): StoredCustomizer | undefined {
    return this.context.getState<PersistedState>()?.customizer;
  }

  storeCustomizer(customizer: StoredCustomizer): void {
    this.context.setState({ ...(this.context.getState<PersistedState>() ?? {}), customizer });
  }

  renderStarted(presetName: string | undefined, definesKey?: string): void {
    this.rendering = true;
    this.startedPreset = presetName;
    this.startedDefines = definesKey;
  }

  renderCompleted(model: MeshModel): void {
    this.rendering = false;
    this.rendered = { model, presetName: this.startedPreset, definesKey: this.startedDefines };
  }

  renderFailed(): void {
    this.rendering = false;
  }

  post(message: WebviewToHostMessage): void {
    this.context.postMessage(message);
  }

  reportDiagnostics(diagnostics: ScadDiagnostic[]): void {
    this.post({ type: "scadDiagnostics", diagnostics });
  }

  async runAction(actionId: string): Promise<void> {
    try {
      const result = await runExport(
        actionId,
        {
          blockName: this.blockName,
          presetName: this.presetName,
          definesKey: this.definesKey,
          rendered: this.rendered,
          rendering: this.rendering,
        },
        (options) => this.context.saveFile(options),
      );
      if (result.kind === "unavailable") {
        this.setNotice(result.message);
      } else if (result.kind === "saved") {
        this.setNotice(`Saved ${decodeURIComponent(result.uri.replace(/^file:\/\//, ""))}`);
      }
    } catch (error) {
      this.setNotice(`Saving failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  getNotice = (): string | undefined => this.notice;

  setNotice(notice: string | undefined): void {
    this.notice = notice;
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
