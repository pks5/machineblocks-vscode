import { readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import * as path from "node:path";
import type {
  GeometryEngineHost,
  GeometryEngineHostModule,
  GeometryEngineManifest,
} from "@machineblocks/geometry-engine";
import { GEOMETRY_ENGINE_PATH_SETTING, localEnginePath, selectedEngine } from "../settings";
import { GEOMETRY_ENGINES, knownEngine, type KnownEngine } from "./catalog";
import { checkManifest, installEngine, publishedEngineVersion, readEnginePackage } from "./installer";
import { compareVersions, highestMatching, satisfiesCaret } from "./semver";

/** com.machineblocks.vscode.EngineInstallation storageDirectory */
export const ENGINE_STORAGE_DIRECTORY = "engines";

/** com.machineblocks.vscode.EngineInstallation updateCheckIntervalHours */
export const ENGINE_UPDATE_CHECK_INTERVAL_HOURS = 24;

/** com.machineblocks.vscode.EngineInstallation updateCheckStateKey */
export const ENGINE_UPDATE_CHECK_STATE_KEY = "machineblocks.engineUpdateCheck";

const UPDATE_CHECK_INTERVAL_MS = ENGINE_UPDATE_CHECK_INTERVAL_HOURS * 60 * 60 * 1000;

/** Last update-check time of each engine, in milliseconds since the epoch. */
export interface EngineUpdateChecks {
  get(engineId: string): number | undefined;
  set(engineId: string, at: number): void | PromiseLike<void>;
}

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
  publishedVersion?: (engine: KnownEngine) => Promise<string | undefined>;
  updateChecks?: EngineUpdateChecks;
  now?: () => number;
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

function memoryUpdateChecks(): EngineUpdateChecks {
  const times = new Map<string, number>();
  return {
    get: (engineId) => times.get(engineId),
    set: (engineId, at) => {
      times.set(engineId, at);
    },
  };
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

function installedPackage(entry: string): { id: string; version: string } | undefined {
  const at = entry.lastIndexOf("@");
  if (at <= 0) {
    return undefined;
  }
  const id = entry.slice(0, at);
  const version = entry.slice(at + 1);
  return compareVersions(version, version) === 0 ? { id, version } : undefined;
}

/** Finds, installs, updates and loads the selected geometry engine (EngineInstallation). */
export class GeometryEngines {
  private readonly loaded = new Map<string, Promise<LoadedEngine>>();
  private readonly installing = new Map<string, Promise<string>>();
  private readonly updating = new Map<string, Promise<string>>();
  private readonly install: (engine: KnownEngine, storageDir: string) => Promise<string>;
  private readonly publishedVersion: (engine: KnownEngine) => Promise<string | undefined>;
  private readonly updateChecks: EngineUpdateChecks;
  private readonly now: () => number;
  private readonly loadModule: (file: string) => unknown;
  private readonly log: (line: string) => void;
  private readonly selected: () => string;
  private readonly localPath: () => string | undefined;

  constructor(private readonly options: GeometryEnginesOptions) {
    this.install = options.install ?? ((engine, storageDir) => installEngine(engine, storageDir));
    this.publishedVersion = options.publishedVersion ?? ((engine) => publishedEngineVersion(engine));
    this.updateChecks = options.updateChecks ?? memoryUpdateChecks();
    this.now = options.now ?? Date.now;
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

  /** The selected engine, installed or updated first when needed. */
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
      const root = await this.updatedRoot(engine, installed);
      await this.removeObsolete(engine, root);
      return root;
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
      await this.removeObsolete(engine, root);
      return root;
    } catch (error) {
      throw new Error(
        `The geometry engine ${engine.displayName} (${engine.id}) is not installed and could not be installed: ${message(error)} To use a local engine package instead, set ${GEOMETRY_ENGINE_PATH_SETTING}.`,
      );
    }
  }

  private async updatedRoot(engine: KnownEngine, installed: string): Promise<string> {
    const pending = this.updating.get(engine.id);
    if (pending) {
      return pending;
    }
    const last = this.updateChecks.get(engine.id);
    if (last !== undefined && this.now() - last < UPDATE_CHECK_INTERVAL_MS) {
      return installed;
    }
    const checking = this.checkForUpdate(engine, installed).finally(() => this.updating.delete(engine.id));
    this.updating.set(engine.id, checking);
    return checking;
  }

  private async checkForUpdate(engine: KnownEngine, installed: string): Promise<string> {
    const installedVersion = path.basename(installed).slice(engine.id.length + 1);
    try {
      const published = await this.publishedVersion(engine);
      if (!published || (compareVersions(published, installedVersion) ?? 0) <= 0) {
        await this.updateChecks.set(engine.id, this.now());
        return installed;
      }
      this.log(`updating ${engine.packageName} from ${installedVersion} to ${published}`);
      const root = await this.install(engine, this.options.storageDir);
      await this.updateChecks.set(engine.id, this.now());
      this.log(`updated ${root}`);
      this.reset();
      return root;
    } catch (error) {
      await this.updateChecks.set(engine.id, this.now());
      this.log(`geometry engine update check failed: ${message(error)}`);
      return installed;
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

  /** Keeps the version in use and removes packages no catalog range accepts, plus older versions of the same engine. */
  private async removeObsolete(engine: KnownEngine, keepRoot: string): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(this.options.storageDir);
    } catch {
      return;
    }
    const keep = path.basename(keepRoot);
    const keepVersions = new Map<string, string>();
    for (const known of GEOMETRY_ENGINES) {
      const versions = entries
        .map(installedPackage)
        .filter((entry): entry is { id: string; version: string } => entry?.id === known.id)
        .map((entry) => entry.version);
      const highest = highestMatching(versions, known.versionRange);
      if (highest) {
        keepVersions.set(known.id, highest);
      }
    }
    keepVersions.set(engine.id, path.basename(keepRoot).slice(engine.id.length + 1));
    for (const entry of entries) {
      if (entry.startsWith(".tmp-") || entry === keep) {
        continue;
      }
      const installed = installedPackage(entry);
      if (!installed) {
        continue;
      }
      const catalog = GEOMETRY_ENGINES.find((candidate) => candidate.id === installed.id);
      const accepted = catalog !== undefined && satisfiesCaret(installed.version, catalog.versionRange);
      const current = keepVersions.get(installed.id) === installed.version;
      if (accepted && current) {
        continue;
      }
      try {
        await rm(path.join(this.options.storageDir, entry), { recursive: true, force: true });
        this.log(`removed obsolete geometry engine ${entry}`);
      } catch (error) {
        this.log(`could not remove obsolete geometry engine ${entry}: ${message(error)}`);
      }
    }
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
