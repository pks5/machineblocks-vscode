import type { CustomizationPlan, EngineMessage } from "@machineblocks/geometry-engine";
import type { CustomizerModel, PresetCatalog } from "./customizer";

export const MODEL_RENDERER_ID = "machineblocks.model";
export const PRESETS_RENDERER_ID = "machineblocks.presets";

/** com.machineblocks.vscode.type.PreparedEngine */
export interface PreparedEngine {
  id: string;
  displayName: string;
  version: string;
  /** Webview URL of the engine's webview part. */
  script: string;
  /** Webview URL of the engine package root, with a trailing slash. */
  baseUrl: string;
}

/** com.machineblocks.vscode.type.PreparedModel */
export interface PreparedModel {
  engine: PreparedEngine;
  /** Opaque to the add-on; goes unchanged to the engine's view. */
  payload: unknown;
  warnings: EngineMessage[];
  blockName: string;
  customization?: CustomizationPlan;
  customizer?: CustomizerModel;
  presetCatalogs?: PresetCatalog[];
}

/** com.machineblocks.vscode.type.PreparedPresets */
export interface PreparedPresets extends PreparedModel {
  targetFqn: string;
  parameterSets: string[];
}

/** Messages the webview renderer sends to its host provider. */
export type WebviewToHostMessage =
  | { type: "attach" }
  | { type: "detach" }
  | { type: "engineDiagnostics"; engineId: string; diagnostics: EngineMessage[] };

export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  const message = value as Partial<WebviewToHostMessage> | undefined;
  switch (message?.type) {
    case "attach":
    case "detach":
      return true;
    case "engineDiagnostics": {
      const { engineId, diagnostics } = message as { engineId?: unknown; diagnostics?: unknown };
      return typeof engineId === "string" && Array.isArray(diagnostics);
    }
    default:
      return false;
  }
}
