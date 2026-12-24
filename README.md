# MachineBlocks for VS Code

Add-on to the [BlockML extension](https://marketplace.visualstudio.com/items?itemName=blockml.blockml)
for MachineBlocks projects. It compiles Blocks to OpenSCAD when you save them and previews them as
rotatable 3D models with STL and 3MF export.

The add-on starts no language server and adds no commands or menus of its own: it plugs into the
BlockML preview (**BlockML: Open Preview**), which picks the renderer by the Block's type.

## Features

| Block type | Preview |
| --- | --- |
| Blocks and Sets (`com.machineblocks.bml.core.Block`, `…Set`) | **MachineBlocks 3D**: the compiled `.scad` rendered in 3D |
| `BlockPresets(T)` catalogs | **MachineBlocks Presets**: T rendered with the catalog's preset file; choose a parameter set from the dropdown |
| `ConfigSet` | The generic Block overview of the BlockML extension |

- **Download STL** / **Download 3MF** in the preview's title bar save the rendered model (for
  presets: the selected parameter set). The file name is the Block name, plus the preset name.
- **Compile on save**: saving a Block or Set writes its `.scad` (and `.json` for presets) with
  `@machineblocks/cli` into the project's output directory, then refreshes its preview and the other
  open MachineBlocks previews, so changes to base Blocks show up. Compiling runs in a worker thread.
- Compile errors appear in the Problems view (collection `machineblocks`); OpenSCAD errors and
  warnings of the preview are listed in the preview and in the Problems view.
- The camera and the selected preset survive refreshes of the preview.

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
| `machineblocks.compileOnSave` | `true` | Compile MachineBlocks BML files to OpenSCAD (`.scad`) and preset (`.json`) files when they are saved. |

When the setting is off, a preview still compiles once if no compiled file exists.

## Limitations

- The first preview of a Block also compiles the generated files its `.scad` imports and that do
  not exist yet (the ConfigSet, child and part types), each in its own compile of about 2 s.
  Saving a ConfigSet does not recompile or refresh previews.
- The preview supplies the SVG assets of `@machineblocks/core` (`pattern/`) to OpenSCAD, because
  the library loads them by computed path. Other files loaded by computed path are not supplied.
- `text()` is not rendered: no fonts are shipped with the OpenSCAD runtime.
- The camera position is kept while a preview is open, but not when the preview is reopened.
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
