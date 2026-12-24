# Changelog

## 0.1.0

- Preview renderer **MachineBlocks 3D** (`machineblocks.model`) for MachineBlocks Blocks and Sets,
  rendered from the compiled `.scad` file with the OpenSCAD WebAssembly runtime.
- Preview renderer **MachineBlocks Presets** (`machineblocks.presets`) for `BlockPresets(T)`
  catalogs: renders T with the compiled preset file and a parameter set picker.
- **Download STL** and **Download 3MF** preview actions.
- Compile on save (`machineblocks.compileOnSave`) in a worker thread, with diagnostics in the
  Problems view and refresh of dependent previews.
- Previews compile missing imported outputs (ConfigSet, child and part types) and supply the
  `@machineblocks/core` SVG assets to OpenSCAD.
- Ships OpenSCAD `2025.03.25.wasm24456` (official, unmodified) with its license texts.
