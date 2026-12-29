# Changelog

## Unreleased

- Installed geometry engines are checked for a newer matching release at most once a day and
  updated when the registry offers one. Versions the catalog no longer accepts, and older
  versions of the same engine, are removed from global storage.
- Geometry engine packages from 3.0.8 on, so OpenSCAD WASM can load Liberation Sans and requested
  system fonts. An older installed engine is replaced on first use.
- Saving a ConfigSet compiles it and refreshes open MachineBlocks previews that imported it.
- Publisher `machineblocks` and license Apache-2.0 are confirmed. `package.json` names the
  git repository `https://github.com/pks5/machineblocks-vscode.git`.
- `npm run vbump:patch` (and major/minor) sets the extension version in `package.json` and
  `MachineBlocksExtension.bml` together.
- `npm run deps:set -- <family> [version]` sets one dependency family: `core` (`@blockml/core`),
  `toolchain` (the other direct `@blockml/*` packages), and `mb-toolchain`
  (`@machineblocks/cli` and `@machineblocks/geometry-engine`).
- **Download** button in the lower left of the 3D view: a menu offers STL and 3MF. The preview
  title bar actions stay available.
- `LICENSE` file with the Apache License 2.0 text.
- Marketplace icon: `icons/machineblocks.png`.
- Command Palette commands **MachineBlocks: Initialize Project** and **MachineBlocks: Update Project**
  run `machineblocks init` and `machineblocks update` of the shipped `@machineblocks/cli`.
  Initialize Project first asks for the reverse-domain package, for example `com.acme.myproject`,
  and explains that it becomes the namespace of the project's Blocks.
- The selected geometry engine decides the render target the add-on compiles with, on save and for
  previews. Compile results are kept in memory per target.
- `@machineblocks/cli` 3.0.3 and geometry engine packages from 3.0.3 on. An older installed OpenSCAD
  WASM engine is replaced on first use, because it does not find the patterns of
  `@machineblocks/scad-library`.
- The contract `@machineblocks/geometry-engine` comes from npm instead of a local checkout.
- **Geometry engines**: the add-on no longer contains OpenSCAD. The 3D preview uses the geometry
  engine selected in `machineblocks.geometryEngine` (replaces `machineblocks.renderer`), installed
  from the npm registry into the extension's global storage on first use, with SHA-512 integrity
  check. `machineblocks.geometryEnginePath` uses a local engine package instead. OpenSCAD WASM
  moved to `@machineblocks/geometry-engine-openscad-wasm` (repository `machineblocks-renderer`),
  together with `.scad` file collection, library assets, preset file handling and the binding plan
  translation. The contract is `@machineblocks/geometry-engine` (API version 1). Requires the
  BlockML extension 1.0.5 (webview resource roots).
- Engine errors and warnings appear in the Problems view with the engine id as source.
- **Customizer** in the MachineBlocks 3D preview: one editor per public Block property, chosen by
  its BML type. Edited values are rendered through the binding plan of `@machineblocks/cli` and
  `encodeDefines` of `@machineblocks/render-target`, and are included in STL/3MF downloads. They
  are kept in the preview state only, never written to BML.
- **Config profile** dropdown above the customizer: selects a profile of the ConfigSet the compile
  resolved. The renderer applies the choice (`encodeDefines` option `configProfile`).
- **Block presets** and **Preset** dropdowns next to the config profile (read-only): list the
  `BlockPresets` catalogs of the previewed Block from the project and installed packages, and
  write the chosen preset's values into the customizer. The choice is not saved. Requires the
  BlockML extension 1.0.4.
- Dependencies: `@machineblocks/cli` 0.3.9, `@blockml/cli`/`@blockml/parser`/`@blockml/lsp`
  0.9.26, `@machineblocks/render-target` 0.3.9.
- Documented the render-agnostic direction: OpenSCAD is the reference renderer; further renderers
  can follow, including several at once during transition phases.
- Setting `machineblocks.renderer` selects the geometry renderer (currently only OpenSCAD WASM).
- Setting `machineblocks.persistCompileOutput` writes the compile to the filesystem or keeps it in
  memory only. The preview is always built from the in-memory compile.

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
