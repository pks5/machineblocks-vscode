import { serialize3mf, serializeStl, type MeshModel } from "@machineblocks/geometry-engine";
import type { SaveFileOptions } from "../blockmlApi";

export const DOWNLOAD_STL = "downloadStl";
export const DOWNLOAD_3MF = "download3mf";

export interface RenderedModel {
  model: MeshModel;
  /** Parameter set the model was rendered with, for the presets preview. */
  presetName?: string;
  /** Engine parameters the model was rendered with. */
  parametersKey?: string;
}

export interface ExportState {
  blockName: string;
  /** Selected parameter set, for the presets preview. */
  presetName?: string;
  /** Engine parameters of the current customizer values. */
  parametersKey?: string;
  rendered?: RenderedModel;
  rendering: boolean;
}

export type ExportResult =
  | { kind: "saved"; uri: string }
  | { kind: "cancelled" }
  | { kind: "unavailable"; message: string };

/** File name without characters that are invalid on common file systems. */
export function fileBaseName(state: Pick<ExportState, "blockName" | "presetName">): string {
  const name = state.presetName ? `${state.blockName} - ${state.presetName}` : state.blockName;
  return name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "model";
}

function unavailable(state: ExportState): string | undefined {
  const { rendered, presetName, rendering } = state;
  if (!rendered) {
    return rendering
      ? "The model is still rendering. Download it when the preview shows it."
      : "There is no rendered model to download yet.";
  }
  if (presetName !== undefined && rendered.presetName !== presetName) {
    return `The preview still shows another preset than "${presetName}". Download it when the preview shows it.`;
  }
  if ((rendered.parametersKey ?? "") !== (state.parametersKey ?? "")) {
    return "The preview is still rendering the customized values. Download it when the preview shows them.";
  }
  return undefined;
}

/** Serializes the displayed model for a download action and hands it to saveFile. */
export async function runExport(
  actionId: string,
  state: ExportState,
  saveFile: (options: SaveFileOptions) => Promise<string | undefined>,
): Promise<ExportResult> {
  if (actionId !== DOWNLOAD_STL && actionId !== DOWNLOAD_3MF) {
    return { kind: "unavailable", message: `Unknown action ${actionId}.` };
  }
  const problem = unavailable(state);
  if (problem) {
    return { kind: "unavailable", message: problem };
  }
  const model = state.rendered!.model;
  const name = fileBaseName(state);
  const options: SaveFileOptions =
    actionId === DOWNLOAD_STL
      ? { suggestedName: `${name}.stl`, data: serializeStl(model), filters: { STL: ["stl"] } }
      : {
          suggestedName: `${name}.3mf`,
          data: serialize3mf(model, { metadata: { Title: name } }),
          filters: { "3MF": ["3mf"] },
        };
  const uri = await saveFile(options);
  return uri ? { kind: "saved", uri } : { kind: "cancelled" };
}
