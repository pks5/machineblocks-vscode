import { workspace } from "vscode";
import { DEFAULT_ENGINE_ID } from "./engine/catalog";

export const COMPILE_ON_SAVE_SETTING = "machineblocks.compileOnSave";
export const PERSIST_COMPILE_OUTPUT_SETTING = "machineblocks.persistCompileOutput";
/** com.machineblocks.vscode.EngineInstallation settingKey and localPathSettingKey */
export const GEOMETRY_ENGINE_SETTING = "machineblocks.geometryEngine";
export const GEOMETRY_ENGINE_PATH_SETTING = "machineblocks.geometryEnginePath";

function configuration() {
  return workspace.getConfiguration("machineblocks");
}

export function compileOnSaveEnabled(): boolean {
  return configuration().get<boolean>("compileOnSave", true);
}

export function persistCompileOutput(): boolean {
  return configuration().get<boolean>("persistCompileOutput", true);
}

export function selectedEngine(): string {
  return configuration().get<string>("geometryEngine", DEFAULT_ENGINE_ID);
}

/** Directory of a local engine package; undefined when the installed package is used. */
export function localEnginePath(): string | undefined {
  const value = configuration().get<string>("geometryEnginePath", "").trim();
  return value === "" ? undefined : value;
}
