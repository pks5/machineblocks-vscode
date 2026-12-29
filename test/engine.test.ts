import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEOMETRY_ENGINES, knownEngine } from "../src/engine/catalog";
import { GeometryEngines } from "../src/engine/geometryEngines";
import { installEngine, publishedEngineVersion } from "../src/engine/installer";
import { compareVersions, highestMatching, satisfiesCaret } from "../src/engine/semver";
import { readTar } from "../src/engine/tar";
import { enginePackageFiles, npmTarball, tar, writePackage } from "./engineFixtures";

const ENGINE = GEOMETRY_ENGINES[0]!;
const REGISTRY = "https://registry.test";
const METADATA_URL = `${REGISTRY}/@machineblocks%2fgeometry-engine-openscad-wasm`;

describe("semver", () => {
  it("matches caret ranges without prereleases", () => {
    expect(satisfiesCaret("3.0.1", "^3.0.1")).toBe(true);
    expect(satisfiesCaret("3.9.0", "^3.0.1")).toBe(true);
    expect(satisfiesCaret("3.0.0", "^3.0.1")).toBe(false);
    expect(satisfiesCaret("4.0.0", "^3.0.1")).toBe(false);
    expect(satisfiesCaret("3.1.0-beta.1", "^3.0.1")).toBe(false);
    expect(satisfiesCaret("0.2.5", "^0.2.1")).toBe(true);
    expect(satisfiesCaret("0.3.0", "^0.2.1")).toBe(false);
    expect(satisfiesCaret("0.0.3", "^0.0.3")).toBe(true);
    expect(satisfiesCaret("0.0.4", "^0.0.3")).toBe(false);
    expect(satisfiesCaret("3.0.1", "3.0.1")).toBe(false);
    expect(satisfiesCaret("x", "^3.0.1")).toBe(false);
  });

  it("picks the highest matching version", () => {
    expect(highestMatching(["3.0.1", "3.10.0", "3.2.0", "4.0.0", "3.11.0-rc.1"], "^3.0.1")).toBe("3.10.0");
    expect(highestMatching(["2.0.0"], "^3.0.1")).toBeUndefined();
  });

  it("compares release versions", () => {
    expect(compareVersions("3.0.8", "3.0.9")).toBeLessThan(0);
    expect(compareVersions("3.2.0", "3.0.8")).toBeGreaterThan(0);
    expect(compareVersions("3.0.8", "3.0.8")).toBe(0);
    expect(compareVersions("3.0.8", "3.1.0-beta.1")).toBeUndefined();
  });
});

describe("readTar", () => {
  it("reads regular files below the prefix, with PAX paths, and skips everything else", () => {
    const archive = tar([
      { path: "package/a.txt", content: "a" },
      { path: "package/dir", content: "", type: "5" },
      { path: "package/link", content: "", type: "2" },
      { path: "other/b.txt", content: "b" },
      { path: `package/${"long/".repeat(30)}c.txt`, content: "c", pax: true },
    ]);
    const files = readTar(archive);
    expect(files.map((file) => [file.path, new TextDecoder().decode(file.content)])).toEqual([
      ["a.txt", "a"],
      [`${"long/".repeat(30)}c.txt`, "c"],
    ]);
  });

  it("refuses entries that leave the package directory", () => {
    expect(() => readTar(tar([{ path: "package/../../evil", content: "x" }]))).toThrow("leaves the package directory");
    expect(() => readTar(tar([{ path: "/etc/passwd", content: "x" }]))).toThrow("leaves the package directory");
  });
});

describe("installEngine", () => {
  let storage: string;
  beforeEach(async () => {
    storage = await mkdtemp(join(tmpdir(), "mb-engines-"));
  });
  afterEach(async () => {
    await rm(storage, { recursive: true, force: true });
  });

  function registry(tarball = npmTarball(), versions: Record<string, string | undefined> = { "3.0.8": undefined, "3.2.0": undefined, "4.0.0": undefined }) {
    const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
    return vi.fn(async (url: string | URL | Request) => {
      if (String(url) === METADATA_URL) {
        const entries = Object.entries(versions).map(([version, override]) => [
          version,
          { dist: { tarball: `${REGISTRY}/t-${version}.tgz`, integrity: override ?? integrity } },
        ]);
        return new Response(JSON.stringify({ versions: Object.fromEntries(entries) }));
      }
      return new Response(new Blob([tarball as Uint8Array<ArrayBuffer>]));
    }) as unknown as typeof fetch;
  }

  it("installs the highest matching release after checking its integrity", async () => {
    const fetch = registry();
    const root = await installEngine(ENGINE, storage, { registry: `${REGISTRY}/`, fetch });
    expect(root).toBe(join(storage, "openscad-wasm@3.2.0"));
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([METADATA_URL, `${REGISTRY}/t-3.2.0.tgz`]);
    expect(await readFile(join(root, "dist/host.cjs"), "utf8")).toContain("exports.host");
    expect(await readdir(storage)).toEqual(["openscad-wasm@3.2.0"]);
    await expect(installEngine(ENGINE, storage, { registry: REGISTRY, fetch })).resolves.toBe(root);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      METADATA_URL,
      `${REGISTRY}/t-3.2.0.tgz`,
      METADATA_URL,
    ]);
    expect(await readdir(storage)).toEqual(["openscad-wasm@3.2.0"]);
  });

  it("reads the highest published matching version from the registry metadata", async () => {
    await expect(publishedEngineVersion(ENGINE, { registry: REGISTRY, fetch: registry() })).resolves.toBe("3.2.0");
    await expect(
      publishedEngineVersion(ENGINE, { registry: REGISTRY, fetch: registry(npmTarball(), { "4.0.0": undefined }) }),
    ).resolves.toBeUndefined();
  });

  it("refuses downloads that do not match their integrity or lack it", async () => {
    await expect(
      installEngine(ENGINE, storage, { registry: REGISTRY, fetch: registry(npmTarball(), { "3.0.8": "sha512-AAAA" }) }),
    ).rejects.toThrow("does not match its integrity");
    await expect(
      installEngine(ENGINE, storage, { registry: REGISTRY, fetch: registry(npmTarball(), { "3.0.8": "sha1-AAAA" }) }),
    ).rejects.toThrow("has no tarball with SHA-512 integrity");
  });

  it("refuses packages that declare another engine or API version and leaves nothing behind", async () => {
    await expect(
      installEngine(ENGINE, storage, { registry: REGISTRY, fetch: registry(npmTarball(enginePackageFiles("other"))) }),
    ).rejects.toThrow("declares the geometry engine other, not openscad-wasm");
    await expect(
      installEngine(ENGINE, storage, {
        registry: REGISTRY,
        fetch: registry(npmTarball(enginePackageFiles("openscad-wasm", "3.0.8", 2))),
      }),
    ).rejects.toThrow("uses geometry engine API version 2");
    expect(await readdir(storage)).toEqual([]);
  });

  it("names the registry when there is no matching version or no network", async () => {
    await expect(
      installEngine(ENGINE, storage, { registry: REGISTRY, fetch: registry(npmTarball(), { "4.0.0": undefined }) }),
    ).rejects.toThrow("has no published version matching ^3.0.8");
    const offline = vi.fn(async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(installEngine(ENGINE, storage, { registry: REGISTRY, fetch: offline })).rejects.toThrow(
      `Could not download the metadata of ${ENGINE.packageName} from ${METADATA_URL}: getaddrinfo ENOTFOUND`,
    );
    const missing = vi.fn(async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    await expect(installEngine(ENGINE, storage, { registry: REGISTRY, fetch: missing })).rejects.toThrow("failed with HTTP 404");
  });
});

describe("GeometryEngines", () => {
  let storage: string;
  beforeEach(async () => {
    storage = await mkdtemp(join(tmpdir(), "mb-engines-"));
  });
  afterEach(async () => {
    await rm(storage, { recursive: true, force: true });
  });

  const options = (overrides: Partial<ConstructorParameters<typeof GeometryEngines>[0]> = {}) => ({
    storageDir: storage,
    selected: () => "openscad-wasm",
    localPath: () => undefined,
    now: () => 1_000_000,
    updateChecks: {
      get: () => 1_000_000,
      set: () => undefined,
    },
    publishedVersion: async () => {
      throw new Error("unexpected update check");
    },
    ...overrides,
  });

  it("installs once on first use, also for concurrent requests, and loads the host part", async () => {
    const install = vi.fn(async () => writePackage(join(storage, "openscad-wasm@3.0.8"), enginePackageFiles("openscad-wasm", "3.0.8")));
    const log = vi.fn();
    const engines = new GeometryEngines(options({ install, log }));
    const [first, second] = await Promise.all([engines.current(), engines.current()]);
    expect(install).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(first).toMatchObject({
      id: "openscad-wasm",
      displayName: "OpenSCAD WASM",
      version: "3.0.8",
      root: join(storage, "openscad-wasm@3.0.8"),
      webviewFile: join(storage, "openscad-wasm@3.0.8", "dist/webview.js"),
    });
    await expect(
      first.host.prepareModel({ target: "t", rootDir: "/", files: [{ path: "B.scad", absolutePath: "/B.scad", rootFile: false }] }, {} as never),
    ).resolves.toEqual({ payload: { entry: "B.scad" }, warnings: [] });
    expect(log).toHaveBeenCalledWith("installing @machineblocks/geometry-engine-openscad-wasm@^3.0.8");
  });

  it("installs when the only installed version is below the catalog range", async () => {
    await writePackage(join(storage, "openscad-wasm@3.0.3"));
    const install = vi.fn(async () =>
      writePackage(join(storage, "openscad-wasm@3.0.8"), enginePackageFiles("openscad-wasm", "3.0.8")),
    );
    const engine = await new GeometryEngines(options({ install })).current();
    expect(install).toHaveBeenCalledTimes(1);
    expect(engine.version).toBe("3.0.8");
    expect(engine.root).toBe(join(storage, "openscad-wasm@3.0.8"));
  });

  it("uses the highest installed matching version without installing", async () => {
    await writePackage(join(storage, "openscad-wasm@3.0.3"));
    await writePackage(join(storage, "openscad-wasm@3.4.0"), enginePackageFiles("openscad-wasm", "3.4.0"));
    await writePackage(join(storage, "openscad-wasm@4.0.0"), enginePackageFiles("openscad-wasm", "4.0.0"));
    await mkdir(join(storage, ".tmp-x"));
    const install = vi.fn();
    const engine = await new GeometryEngines(options({ install })).current();
    expect(engine.version).toBe("3.4.0");
    expect(install).not.toHaveBeenCalled();
    expect((await readdir(storage)).sort()).toEqual([".tmp-x", "openscad-wasm@3.4.0"]);
  });

  it("installs a newer matching release when the daily update check is due", async () => {
    await writePackage(join(storage, "openscad-wasm@3.0.8"), enginePackageFiles("openscad-wasm", "3.0.8"));
    const checks = new Map<string, number>();
    const install = vi.fn(async () =>
      writePackage(join(storage, "openscad-wasm@3.2.0"), enginePackageFiles("openscad-wasm", "3.2.0")),
    );
    const publishedVersion = vi.fn(async () => "3.2.0");
    const engines = new GeometryEngines(
      options({
        install,
        publishedVersion,
        updateChecks: {
          get: (id) => checks.get(id),
          set: (id, at) => {
            checks.set(id, at);
          },
        },
      }),
    );
    const [first, second] = await Promise.all([engines.current(), engines.current()]);
    expect(publishedVersion).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(1);
    expect(first.version).toBe("3.2.0");
    expect(second.root).toBe(first.root);
    expect(checks.get("openscad-wasm")).toBe(1_000_000);
    expect(await readdir(storage)).toEqual(["openscad-wasm@3.2.0"]);
  });

  it("keeps the installed engine when the update check is not due or the registry fails", async () => {
    await writePackage(join(storage, "openscad-wasm@3.0.8"), enginePackageFiles("openscad-wasm", "3.0.8"));
    const publishedVersion = vi.fn(async () => "3.2.0");
    const recent = await new GeometryEngines(options({ publishedVersion })).current();
    expect(recent.version).toBe("3.0.8");
    expect(publishedVersion).not.toHaveBeenCalled();

    const log = vi.fn();
    const failed = await new GeometryEngines(
      options({
        log,
        publishedVersion: async () => {
          throw new Error("offline.");
        },
        updateChecks: { get: () => undefined, set: () => undefined },
      }),
    ).current();
    expect(failed.version).toBe("3.0.8");
    expect(log).toHaveBeenCalledWith("geometry engine update check failed: offline.");
  });

  it("prefers a local engine package and offers it as a resource root", async () => {
    const local = await writePackage(join(storage, "checkout"));
    const install = vi.fn();
    const engines = new GeometryEngines(options({ install, localPath: () => local }));
    expect((await engines.current()).root).toBe(local);
    expect(engines.resourceRoots()).toEqual([storage, local]);
    expect(new GeometryEngines(options()).resourceRoots()).toEqual([storage]);
    expect(install).not.toHaveBeenCalled();
    expect(await readdir(storage)).toEqual(["checkout"]);
  });

  it("explains a failed installation and how to use a local package", async () => {
    const log = vi.fn();
    const engines = new GeometryEngines(
      options({
        log,
        install: async () => {
          throw new Error("offline.");
        },
      }),
    );
    await expect(engines.current()).rejects.toThrow(
      "The geometry engine OpenSCAD WASM (openscad-wasm) is not installed and could not be installed: offline. To use a local engine package instead, set machineblocks.geometryEnginePath.",
    );
    engines.prefetch();
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("geometry engine not available")));
  });

  it("refuses unknown engines, foreign packages, escaping paths, and missing host exports", async () => {
    await expect(new GeometryEngines(options({ selected: () => "native" })).current()).rejects.toThrow(
      'The geometry engine "native" is unknown. Known engines: openscad-wasm.',
    );
    const foreign = await writePackage(join(storage, "foreign"), enginePackageFiles("other"));
    await expect(new GeometryEngines(options({ localPath: () => foreign })).current()).rejects.toThrow(
      "declares the geometry engine other, not openscad-wasm",
    );
    const escaping = enginePackageFiles();
    escaping[0] = { path: "package.json", content: String(escaping[0]!.content).replace("./dist/host.cjs", "../host.cjs") };
    const escapingRoot = await writePackage(join(storage, "escaping"), escaping);
    await expect(new GeometryEngines(options({ localPath: () => escapingRoot })).current()).rejects.toThrow(
      "names ../host.cjs, which is not a file in its package",
    );
    const local = await writePackage(join(storage, "nohost"));
    await expect(new GeometryEngines(options({ localPath: () => local, loadModule: () => ({}) })).current()).rejects.toThrow(
      "exports no host",
    );
    await expect(
      new GeometryEngines(
        options({
          localPath: () => local,
          loadModule: () => {
            throw new Error("syntax");
          },
        }),
      ).current(),
    ).rejects.toThrow("failed: syntax");
    await expect(new GeometryEngines(options({ localPath: () => join(storage, "none") })).current()).rejects.toThrow(
      "contains no package.json",
    );
  });

  it("reloads the host part after reset", async () => {
    const local = await writePackage(join(storage, "checkout"));
    const loadModule = vi.fn(() => ({ host: { prepareModel: vi.fn(), preparePresets: vi.fn() } }));
    const engines = new GeometryEngines(options({ localPath: () => local, loadModule }));
    await engines.current();
    await engines.current();
    expect(loadModule).toHaveBeenCalledTimes(1);
    engines.reset();
    await engines.current();
    expect(loadModule).toHaveBeenCalledTimes(2);
  });

  it("knows the engines of the catalog", () => {
    expect(knownEngine("openscad-wasm")).toBe(ENGINE);
  });
});
