import { workspace } from "vscode";
import { OPENSCAD_WASM_RENDERER } from "./shared/protocol";

export const COMPILE_ON_SAVE_SETTING = "machineblocks.compileOnSave";
export const RENDERER_SETTING = "machineblocks.renderer";
export const PERSIST_COMPILE_OUTPUT_SETTING = "machineblocks.persistCompileOutput";

export { OPENSCAD_WASM_RENDERER };

/** Available GeometryRenderer ids; the setting enum lists the same values. */
export const AVAILABLE_RENDERERS: readonly string[] = [OPENSCAD_WASM_RENDERER];

function configuration() {
  return workspace.getConfiguration("machineblocks");
}

export function compileOnSaveEnabled(): boolean {
  return configuration().get<boolean>("compileOnSave", true);
}

export function persistCompileOutput(): boolean {
  return configuration().get<boolean>("persistCompileOutput", true);
}

export function selectedRenderer(): string {
  return configuration().get<string>("renderer", OPENSCAD_WASM_RENDERER);
}

export function isAvailableRenderer(rendererId: string): boolean {
  return AVAILABLE_RENDERERS.includes(rendererId);
}
