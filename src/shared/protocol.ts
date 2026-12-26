import type {
  CollectedScad,
  Diagnostic as ScadDiagnostic,
} from "@machineblocks/scad-renderer";
import type { BindingPlan } from "@machineblocks/render-target/customizer";
import type { CustomizerModel, PresetCatalog } from "./customizer";

export const MODEL_RENDERER_ID = "machineblocks.model";
export const PRESETS_RENDERER_ID = "machineblocks.presets";

/** GeometryRenderer.rendererId of the reference engine. Safe to import from the webview. */
export const OPENSCAD_WASM_RENDERER = "openscad-wasm";

/** com.machineblocks.vscode.type.PreparedModel */
export interface PreparedModel extends CollectedScad {
  scadPath: string;
  blockName: string;
  geometryRenderer: string;
  customizer?: CustomizerModel;
  presetCatalogs?: PresetCatalog[];
  bindingPlan?: BindingPlan;
}

/** com.machineblocks.vscode.type.PreparedPresets */
export interface PreparedPresets extends PreparedModel {
  targetFqn: string;
  presetFile: string;
  presetFilePath: string;
  parameterSets: string[];
}

/** Messages the webview renderer sends to its host provider. */
export type WebviewToHostMessage =
  | { type: "attach" }
  | { type: "detach" }
  | { type: "scadDiagnostics"; diagnostics: ScadDiagnostic[] };

export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  const message = value as Partial<WebviewToHostMessage> | undefined;
  switch (message?.type) {
    case "attach":
    case "detach":
      return true;
    case "scadDiagnostics":
      return Array.isArray((message as { diagnostics?: unknown }).diagnostics);
    default:
      return false;
  }
}
