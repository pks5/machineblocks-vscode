/** com.machineblocks.vscode.GeometryEngine */
export interface KnownEngine {
  id: string;
  displayName: string;
  packageName: string;
  /** Caret range of accepted package versions. */
  versionRange: string;
  /** Render target the engine reads; every compile for this engine uses it. */
  compileTarget: string;
}

/** MachineBlocksExtension geometryEngines, in setting enum order. */
export const GEOMETRY_ENGINES: readonly KnownEngine[] = [
  {
    id: "openscad-wasm",
    displayName: "OpenSCAD WASM",
    packageName: "@machineblocks/geometry-engine-openscad-wasm",
    versionRange: "^3.0.8",
    compileTarget: "machineblocks-v3-scad",
  },
];

export const DEFAULT_ENGINE_ID = GEOMETRY_ENGINES[0]!.id;

export function knownEngine(id: string): KnownEngine {
  const engine = GEOMETRY_ENGINES.find((candidate) => candidate.id === id);
  if (!engine) {
    const known = GEOMETRY_ENGINES.map((candidate) => candidate.id).join(", ");
    throw new Error(`The geometry engine "${id}" is unknown. Known engines: ${known}.`);
  }
  return engine;
}
