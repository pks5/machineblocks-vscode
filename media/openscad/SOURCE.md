# Corresponding source for the OpenSCAD runtime

`openscad.js` and `openscad.wasm` in this directory are the unmodified contents of

- archive: <https://files.openscad.org/playground/OpenSCAD-2025.03.25.wasm24456-WebAssembly-web.zip>
- archive SHA-256: `0968af31b9c9b3bba68d9031de1695ccae51c32231a1aab4ef27b18c86379f3b`
  (identical to the published `.sha256`; a PGP signature `.asc` is published next to it)

## OpenSCAD source

The binary was built from the OpenSCAD repository at revision

    ce5039f8a9545ad5a8cf197b3ca11c0939bc67f1

(2025-03-25, the merge of pull request #5717), including its git submodules:

    git clone https://github.com/openscad/openscad.git
    cd openscad
    git checkout ce5039f8a9545ad5a8cf197b3ca11c0939bc67f1
    git submodule update --init --recursive

## Build

OpenSCAD's README ("Building for WebAssembly") describes the browser build:

    ./scripts/wasm-base-docker-run.sh emcmake cmake -B build-web -DCMAKE_BUILD_TYPE=Release -DEXPERIMENTAL=1
    ./scripts/wasm-base-docker-run.sh cmake --build build-web -j2

`scripts/wasm-base-docker-run.sh` runs the build in the Docker image `openscad/wasm-base`, which
contains the Emscripten toolchain and the prebuilt libraries (CGAL, GMP, MPFR, Boost, Eigen,
Manifold, FreeType, HarfBuzz, Fontconfig, GLib, libxml2, double-conversion and others). Its build
recipe lives in <https://github.com/openscad/openscad-wasm>.

## Open points

- The build script uses `openscad/wasm-base:latest`, not a pinned image digest. The exact versions
  of the statically linked libraries used for this binary are therefore not recorded here.
- Before publishing the extension, the publisher must decide how it provides the corresponding
  source under GPL-3.0 section 6: either by keeping a copy of the source (OpenSCAD at the revision
  above plus the `wasm-base` sources) available itself, or by a written offer valid for three
  years with the publisher's contact address. Pointing only to third-party servers requires the
  publisher to ensure they stay available. This needs a legal review.
