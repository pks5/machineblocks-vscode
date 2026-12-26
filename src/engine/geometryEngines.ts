import { readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import * as path from "node:path";
import type {
  GeometryEngineHost,
  GeometryEngineHostModule,
  GeometryEngineManifest,
} from "@machineblocks/geometry-engine";
import { GEOMETRY_ENGINE_PATH_SETTING, localEnginePath, selectedEngine } from "../settings";
import { knownEngine, type KnownEngine } from "./catalog";
import { checkManifest, installEngine, readEnginePackage } from "./installer";
import { highestMatching } from "./semver";

/** com.machineblocks.vscode.EngineInstallation storageDirectory */
export const ENGINE_STORAGE_DIRECTORY = "engines";

/** The selected engine's package with its host part loaded. */
export interface LoadedEngine {
  id: string;
  displayName: string;
  version: string;
  /** Package root directory. */
  root: string;
  manifest: GeometryEngineManifest;
  host: GeometryEngineHost;
  /** Absolute path of the webview part. */
  webviewFile: string;
}

export interface GeometryEnginesOptions {
  /** `<globalStorage>/engines` */
  storageDir: string;
  install?: (engine: KnownEngine, storageDir: string) => Promise<string>;
  loadModule?: (file: string) => unknown;
  log?: (line: string) => void;
  selected?: () => string;
  localPath?: () => string | undefined;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function loadFresh(file: string): unknown {
  const load = createRequire(file);
  delete load.cache[load.resolve(file)];
  return load(file);
}

/** A manifest path that stays inside the package. */
function packageFile(root: string, relative: string, engineId: string): string {
  const file = path.resolve(root, relative);
  const inside = path.relative(root, file);
  if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) {
    throw new Error(`The geometry engine ${engineId} names ${relative}, which is not a file in its package.`);
  }
  return file;
}

/** Finds, installs and loads the selected geometry engine (EngineInstallation). */
export class GeometryEngines {
  private readonly loaded = new Map<string, Promise<LoadedEngine>>();
  private readonly installing = new Map<string, Promise<string>>();
  private readonly install: (engine: KnownEngine, storageDir: string) => Promise<string>;
  private readonly loadModule: (file: string) => unknown;
  private readonly log: (line: string) => void;
  private readonly selected: () => string;
  private readonly localPath: () => string | undefined;

  constructor(private readonly options: GeometryEnginesOptions) {
    this.install = options.install ?? ((engine, storageDir) => installEngine(engine, storageDir));
    this.loadModule = options.loadModule ?? loadFresh;
    this.log = options.log ?? (() => undefined);
    this.selected = options.selected ?? selectedEngine;
    this.localPath = options.localPath ?? localEnginePath;
  }

  /** Directories the preview page may load engine files from. */
  resourceRoots(): string[] {
    const local = this.localPath();
    return [this.options.storageDir, ...(local ? [path.resolve(local)] : [])];
  }

  /** The selected engine, installed first when no package is available. */
  async current(): Promise<LoadedEngine> {
    const engine = knownEngine(this.selected());
    const root = await this.packageRoot(engine);
    return this.load(engine, root);
  }

  /** Installs and loads the selected engine in the background. */
  prefetch(): void {
    this.current().then(
      (engine) => this.log(`geometry engine ${engine.id} ${engine.version} from ${engine.root}`),
      (error: unknown) => this.log(`geometry engine not available: ${message(error)}`),
    );
  }

  /** Forgets loaded host parts, so a changed setting or local package takes effect. */
  reset(): void {
    this.loaded.clear();
  }

  private async packageRoot(engine: KnownEngine): Promise<string> {
    const local = this.localPath();
    if (local) {
      return path.resolve(local);
    }
    const installed = await this.installedRoot(engine);
    if (installed) {
      return installed;
    }
    let pending = this.installing.get(engine.id);
    if (!pending) {
      this.log(`installing ${engine.packageName}@${engine.versionRange}`);
      pending = this.install(engine, this.options.storageDir).finally(() => this.installing.delete(engine.id));
      this.installing.set(engine.id, pending);
    }
    try {
      const root = await pending;
      this.log(`installed ${root}`);
      return root;
    } catch (error) {
      throw new Error(
        `The geometry engine ${engine.displayName} (${engine.id}) is not installed and could not be installed: ${message(error)} To use a local engine package instead, set ${GEOMETRY_ENGINE_PATH_SETTING}.`,
      );
    }
  }

  private async installedRoot(engine: KnownEngine): Promise<string | undefined> {
    let entries: string[];
    try {
      entries = await readdir(this.options.storageDir);
    } catch {
      return undefined;
    }
    const prefix = `${engine.id}@`;
    const version = highestMatching(
      entries.filter((entry) => entry.startsWith(prefix)).map((entry) => entry.slice(prefix.length)),
      engine.versionRange,
    );
    return version ? path.join(this.options.storageDir, `${prefix}${version}`) : undefined;
  }

  private load(engine: KnownEngine, root: string): Promise<LoadedEngine> {
    const key = `${engine.id}@${root}`;
    let loading = this.loaded.get(key);
    if (!loading) {
      loading = this.loadPackage(engine, root);
      this.loaded.set(key, loading);
      loading.catch(() => this.loaded.delete(key));
    }
    return loading;
  }

  private async loadPackage(engine: KnownEngine, root: string): Promise<LoadedEngine> {
    const { manifest, version } = await readEnginePackage(root);
    checkManifest(engine, manifest, `The geometry engine package in ${root}`);
    const hostFile = packageFile(root, manifest.host, engine.id);
    const webviewFile = packageFile(root, manifest.webview, engine.id);
    let module: Partial<GeometryEngineHostModule> | undefined;
    try {
      module = this.loadModule(hostFile) as Partial<GeometryEngineHostModule> | undefined;
    } catch (error) {
      throw new Error(`Loading the geometry engine ${engine.id} from ${hostFile} failed: ${message(error)}`);
    }
    const host = module?.host;
    if (typeof host?.prepareModel !== "function" || typeof host.preparePresets !== "function") {
      throw new Error(`${hostFile} of the geometry engine ${engine.id} exports no host.`);
    }
    return { id: engine.id, displayName: engine.displayName, version, root, manifest, host, webviewFile };
  }
}
