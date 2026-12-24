# OpenSCAD WebAssembly runtime

This directory contains the official WebAssembly build of OpenSCAD, **unmodified**:

| File | SHA-256 |
| --- | --- |
| `openscad.js` | `904a47f29e63afb597bedef747da3b457d8ea17cc793c462c6c8b444e918a62e` |
| `openscad.wasm` | `f72ce246c02c0e501990837102be383326b153fd761774ebfacce5c80c5ecf26` |

- Version: OpenSCAD `2025.03.25.wasm24456` (the binary reports git revision `ce5039f8a`).
- Origin: `OpenSCAD-2025.03.25.wasm24456-WebAssembly-web.zip` from
  <https://files.openscad.org/playground/>, extracted without changes.
- Copyright: The OpenSCAD Developers and the authors of the linked libraries.

## License

OpenSCAD is free software: you can redistribute it and/or modify it under the terms of the GNU
General Public License as published by the Free Software Foundation; either version 2 of the
License, or (at your option) any later version, with the linking exception stated in
[`COPYING`](COPYING).

The WebAssembly binary statically links CGAL, which is licensed under GPL-3.0-or-later, and other
libraries under LGPL, Apache-2.0, MPL-2.0, BSL-1.0, BSD and MIT licenses. The combined binary is
therefore distributed under the terms of the **GNU General Public License, version 3**
([`GPL-3.0.txt`](GPL-3.0.txt)).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details.

## Relation to the rest of the extension

The MachineBlocks extension loads these files in its preview webview as a separate program: it
starts the runtime in a Web Worker, writes `.scad` files into its virtual file system, runs it
and reads the exported mesh back. The extension's own code is licensed separately (see the
extension's `package.json`); this directory keeps its GPL license.

The corresponding source code is described in [`SOURCE.md`](SOURCE.md).
