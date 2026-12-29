# MachineBlocks for VS Code

Add-on to the [BlockML extension](https://marketplace.visualstudio.com/items?itemName=blockml.blockml)
for MachineBlocks projects. It compiles Blocks when you save them and previews them as rotatable 3D
models with STL and 3MF export. The add-on is render-agnostic: geometry comes from a **geometry
engine**, a separate package that is installed on first use. OpenSCAD WASM
(`@machineblocks/geometry-engine-openscad-wasm`) is the reference engine.

The add-on starts no language server and adds no preview commands or menus of its own: it plugs into the
BlockML preview (**BlockML: Open Preview**), which picks the renderer by the Block's type.
The Command Palette offers **MachineBlocks: Initialize Project** and **MachineBlocks: Update Project**,
which run `machineblocks init` and `machineblocks update` of the shipped `@machineblocks/cli`.

## Features

| Block type | Preview |
| --- | --- |
| Blocks and Sets (`com.machineblocks.bml.core.Block`, `…Set`) | **MachineBlocks 3D**: the in-memory compile rendered in 3D |
| `BlockPresets(T)` catalogs | **MachineBlocks Presets**: T rendered with the catalog's preset file; choose a parameter set from the dropdown |
| `ConfigSet` | The generic Block overview of the BlockML extension |

- **Customizer** (MachineBlocks 3D only): a list of the Block's public properties next to the
  model, or below it in narrow previews. Change a value and the model is rendered again with it;
  the BML file is not changed and values are not saved anywhere except the open preview. The
  geometry engine translates the values (OpenSCAD WASM: `-D` overrides, no preset file).
  Properties the engine does not apply are marked **no effect**; expression values are read-only.
  Above the list, **Config profile** selects a profile of the ConfigSet the compile used (for
  example fine or standard printer settings). **Block presets** lists the preset catalogs
  (`BlockPresets`) of the Block found in the project and installed packages; choosing a
  **Preset** writes its values into the customizer once. Presets are read-only, and the choice
  is not saved.
- **Download** in the lower left corner of the 3D view opens a menu with **STL** and **3MF**.
  The same downloads remain available as **Download STL** / **Download 3MF** in the preview's
  title bar. Both save the rendered model (for presets: the selected parameter set; for the
  customizer: the edited values). The file name is the Block name, plus the preset name.
- **Compile on save**: saving a Block, Set or ConfigSet compiles it with `@machineblocks/cli` into
  memory, then refreshes its preview and the other open MachineBlocks previews, so changes to base
  Blocks and ConfigSets show up. ConfigSets have no 3D preview; saving one still updates the Blocks
  that import it. Compiling runs in a worker thread. `machineblocks.persistCompileOutput` decides
  whether the compile is also written to the project's output directory.
- Compile errors appear in the Problems view (collection `machineblocks`); errors and warnings of
  the geometry engine are listed in the preview and in the Problems view, with the engine id as
  source.
- The camera, the selected preset and the customizer values survive refreshes of the preview.
- **Initialize Project** (`machineblocks.init`): enter a reverse-domain package such as
  `com.acme.myproject`, choose a folder, and the add-on runs `machineblocks init` there. The
  input box explains that this value becomes the namespace of the project's Blocks. The CLI
  scaffolds a BlockML project, records the MachineBlocks profile, writes a default ConfigSet,
  and runs `npm install`.
- **Update Project** (`machineblocks.update`): choose a folder and the add-on runs
  `machineblocks update` there. The CLI points the MachineBlocks and BlockML package versions
  at the versions of the CLI the add-on ships, then runs `npm install`.

## Requirements

- VS Code with the BlockML extension (`blockml.blockml` 1.0.5 or newer, preview API version 1). It
  is installed automatically as an extension dependency.
- Network access to the npm registry on first use of a geometry engine, or a local engine package
  in `machineblocks.geometryEnginePath`.
- An extension host running **Node.js 20 or newer** (required by `@machineblocks/cli`).
- A MachineBlocks project: a folder whose `package.json` declares `blockml.library` and depends on
  the MachineBlocks BML libraries.

The add-on compiles with its own bundled `@machineblocks/cli`, not with the project's CLI version.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `machineblocks.compileOnSave` | `true` | Compile MachineBlocks BML files when they are saved. The result is kept in memory. |
| `machineblocks.geometryEngine` | `openscad-wasm` | Geometry engine for the 3D preview. It is installed from the npm registry on first use. |
| `machineblocks.geometryEnginePath` | `""` | Directory of a local geometry engine package, used instead of the installed one (for engine development or offline use). |
| `machineblocks.persistCompileOutput` | `true` | Write compiled output (for example `.scad` and preset `.json`) to the filesystem. When off, the compile stays in memory only. |

The preview is always built from the in-memory compile, whether or not files are written. When
compile on save is off, a preview still compiles once if memory has no result yet.

## Geometry engines

The setting `machineblocks.geometryEngine` lists every engine the add-on knows; VS Code settings
have no dynamic choices. On activation and when the setting changes, the add-on looks for the
selected engine in its global storage (`engines/<id>@<version>`) and otherwise installs the highest
release of its package that matches the add-on's version range from `https://registry.npmjs.org`,
after checking the package's SHA-512 integrity. When a matching version is already installed, the
add-on looks for a newer matching release at most once a day and installs it when the registry
offers one. If that check fails, the installed version stays in use. Versions that the catalog
no longer accepts, and older versions of the same engine, are removed from global storage.
Without network access the preview says so; set `machineblocks.geometryEnginePath` to a local
package directory instead. A local package is not updated.

An engine package declares `machineblocks.geometryEngine` in its `package.json` (contract
`@machineblocks/geometry-engine`, API version 1): a host part that turns the compile into an
opaque payload, and a webview script that renders the payload into a mesh.

The selected engine also decides the BlockML render target the add-on compiles with, on save and for
previews: `machineblocks-v3-scad` for OpenSCAD WASM, which ships with the add-on. The render target of
another engine must be a dependency of the project. The setting applies to VS Code only; the
`machineblocks` command line uses `--engine` or `machineblocks.engine` in the project's `package.json`.

## Limitations

- The first preview of a Block can also compile definitions the engine asks for (OpenSCAD WASM:
  generated files the `.scad` imports, such as the ConfigSet, child and part types), each in its
  own compile of about 2 s.
- Limitations of OpenSCAD WASM itself (assets loaded by computed path) are documented in its
  package. From 3.0.8 on it ships Liberation Sans and loads requested desktop fonts.
- The camera position is kept while a preview is open, but not when the preview is reopened.
- The customizer needs a BlockML extension that provides type descriptions; with older versions
  every value is edited as JSON. Lists are always edited as JSON. For Sets the customizer has no
  effect yet, and values cannot be saved as presets yet.
- Each compile takes about two seconds; previews that depend on a saved Block are recompiled one
  after another.

## Licenses

The add-on ships no geometry runtime. The OpenSCAD WASM engine package contains the official,
unmodified WebAssembly build of [OpenSCAD](https://openscad.org) under GPL-3.0, with its license
texts and source offer; it is downloaded separately and runs in a Web Worker of the preview. The
add-on's own code is licensed under the Apache License 2.0 in `LICENSE`.

## Development

```bash
npm install
npm run build        # out/ (extension host) and media/preview.js (webview)
npm test             # Vitest
npm run test:coverage
npx blockml validate # the BML model in blocks/ is the source of truth
npm run vbump:patch  # sets package.json and MachineBlocksExtension.bml together
npm run deps:set -- core                 # list @blockml/core
npm run deps:set -- toolchain 0.9.27     # other direct @blockml/* packages
npm run deps:set -- mb-toolchain 3.0.6   # @machineblocks/cli and geometry-engine
```

Run the add-on with the BlockML extension in an Extension Development Host:

```bash
code --extensionDevelopmentPath="$PWD" --extensionDevelopmentPath="$PWD/../blockml-vscode" ../mb-test2
```

To test an unpublished engine, set `machineblocks.geometryEnginePath` to its package directory, for
example `../machineblocks-renderer/packages/machineblocks-geometry-engine-openscad-wasm` (built with
`npm run build` there).
