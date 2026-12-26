# MachineBlocks for VS Code

Add-on to the [BlockML extension](https://marketplace.visualstudio.com/items?itemName=blockml.blockml)
for MachineBlocks projects. It compiles Blocks when you save them and previews them as rotatable 3D
models with STL and 3MF export. OpenSCAD is the reference renderer; the add-on is meant to stay
render-agnostic so further renderers can be added later.

The add-on starts no language server and adds no commands or menus of its own: it plugs into the
BlockML preview (**BlockML: Open Preview**), which picks the renderer by the Block's type.

## Features

| Block type | Preview |
| --- | --- |
| Blocks and Sets (`com.machineblocks.bml.core.Block`, `…Set`) | **MachineBlocks 3D**: the in-memory compile rendered in 3D |
| `BlockPresets(T)` catalogs | **MachineBlocks Presets**: T rendered with the catalog's preset file; choose a parameter set from the dropdown |
| `ConfigSet` | The generic Block overview of the BlockML extension |

- **Customizer** (MachineBlocks 3D only): a list of the Block's public properties next to the
  model, or below it in narrow previews. Change a value and the model is rendered again with it;
  the BML file is not changed and values are not saved anywhere except the open preview. The
  renderer translates the values (for OpenSCAD: `-D` overrides, no preset file). Properties the
  current renderer does not apply are marked **no effect**; expression values are read-only.
  Above the list, **Config profile** selects a profile of the ConfigSet the compile used (for
  example fine or standard printer settings). **Block presets** lists the preset catalogs
  (`BlockPresets`) of the Block found in the project and installed packages; choosing a
  **Preset** writes its values into the customizer once. Presets are read-only, and the choice
  is not saved.
- **Download STL** / **Download 3MF** in the preview's title bar save the rendered model (for
  presets: the selected parameter set; for the customizer: the edited values). The file name is
  the Block name, plus the preset name.
- **Compile on save**: saving a Block or Set compiles it with `@machineblocks/cli` into memory, then
  refreshes its preview and the other open MachineBlocks previews, so changes to base Blocks show up.
  Compiling runs in a worker thread. `machineblocks.persistCompileOutput` decides whether the compile
  is also written to the project's output directory.
- Compile errors appear in the Problems view (collection `machineblocks`); OpenSCAD errors and
  warnings of the preview are listed in the preview and in the Problems view.
- The camera, the selected preset and the customizer values survive refreshes of the preview.

## Requirements

- VS Code with the BlockML extension (`blockml.blockml`, preview API version 1). It is installed
  automatically as an extension dependency.
- An extension host running **Node.js 20 or newer** (required by `@machineblocks/cli`).
- A MachineBlocks project: a folder whose `package.json` declares `blockml.library` and depends on
  the MachineBlocks BML libraries.

The add-on compiles with its own bundled `@machineblocks/cli`, not with the project's CLI version.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `machineblocks.compileOnSave` | `true` | Compile MachineBlocks BML files when they are saved. The result is kept in memory. |
| `machineblocks.renderer` | `openscad-wasm` | Geometry renderer for the 3D preview. OpenSCAD WASM is the reference renderer. |
| `machineblocks.persistCompileOutput` | `true` | Write compiled output (for example `.scad` and preset `.json`) to the filesystem. When off, the compile stays in memory only. |

The preview is always built from the in-memory compile, whether or not files are written. When
compile on save is off, a preview still compiles once if memory has no result yet.

## Limitations

- The first preview of a Block also compiles the generated files its `.scad` imports and that do
  not exist yet (the ConfigSet, child and part types), each in its own compile of about 2 s.
  Saving a ConfigSet does not recompile or refresh previews.
- The preview supplies the SVG assets of `@machineblocks/core` (`pattern/`) to OpenSCAD, because
  the library loads them by computed path. Other files loaded by computed path are not supplied.
- `text()` is not rendered: no fonts are shipped with the OpenSCAD runtime.
- The camera position is kept while a preview is open, but not when the preview is reopened.
- The customizer needs a BlockML extension that provides type descriptions; with older versions
  every value is edited as JSON. Lists are always edited as JSON. For Sets the customizer has no
  effect yet, and values cannot be saved as presets yet.
- Each compile takes about two seconds; previews that depend on a saved Block are recompiled one
  after another.

## OpenSCAD license

The preview uses the official, unmodified WebAssembly build of
[OpenSCAD](https://openscad.org) `2025.03.25.wasm24456`, shipped in `media/openscad/`. OpenSCAD is
licensed under the GPL (version 2 or later); the WebAssembly binary links CGAL and is distributed
under **GPL-3.0**. The license texts (`COPYING`, `GPL-3.0.txt`), a notice (`NOTICE.md`) and how to
obtain the corresponding source (`SOURCE.md`) are in `media/openscad/`. The runtime runs as a
separate program in a Web Worker of the preview; the add-on's own code is licensed under the
license in `package.json`.

## Development

```bash
npm install
npm run build        # out/ (extension host) and media/preview.js (webview)
npm test             # Vitest
npm run test:coverage
npx blockml validate # the BML model in blocks/ is the source of truth
```

Run the add-on with the BlockML extension in an Extension Development Host:

```bash
code --extensionDevelopmentPath="$PWD" --extensionDevelopmentPath="$PWD/../blockml-vscode" ../mb-test2
```
