import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { gunzipSync } from "node:zlib";
import {
  GEOMETRY_ENGINE_API_VERSION,
  readGeometryEngineManifest,
  type GeometryEngineManifest,
} from "@machineblocks/geometry-engine";
import type { KnownEngine } from "./catalog";
import { highestMatching } from "./semver";
import { readTar } from "./tar";

/** com.machineblocks.vscode.EngineInstallation registry */
export const NPM_REGISTRY = "https://registry.npmjs.org";

export interface EnginePackage {
  manifest: GeometryEngineManifest;
  version: string;
}

interface PackageMetadata {
  versions?: Record<string, { dist?: { tarball?: string; integrity?: string } }>;
}

export interface InstallOptions {
  registry?: string;
  fetch?: typeof fetch;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Manifest and version of the engine package in a directory. */
export async function readEnginePackage(directory: string): Promise<EnginePackage> {
  let text: string;
  try {
    text = await readFile(path.join(directory, "package.json"), "utf8");
  } catch {
    throw new Error(`${directory} contains no package.json.`);
  }
  const json = JSON.parse(text) as { version?: unknown };
  return { manifest: readGeometryEngineManifest(json), version: typeof json.version === "string" ? json.version : "0.0.0" };
}

/** Throws unless the manifest declares the engine with the supported API version. */
export function checkManifest(engine: KnownEngine, manifest: GeometryEngineManifest, source: string): void {
  if (manifest.id !== engine.id) {
    throw new Error(`${source} declares the geometry engine ${manifest.id}, not ${engine.id}.`);
  }
  if (manifest.apiVersion !== GEOMETRY_ENGINE_API_VERSION) {
    throw new Error(
      `${source} uses geometry engine API version ${manifest.apiVersion}; this MachineBlocks version supports ${GEOMETRY_ENGINE_API_VERSION}.`,
    );
  }
}

async function download(fetchImpl: typeof fetch, url: string, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    throw new Error(`Could not download ${what} from ${url}: ${message(error)}`);
  }
  if (!response.ok) {
    throw new Error(`Downloading ${what} from ${url} failed with HTTP ${response.status}.`);
  }
  return response;
}

async function exists(directory: string): Promise<boolean> {
  try {
    await stat(directory);
    return true;
  } catch {
    return false;
  }
}

async function readMetadata(engine: KnownEngine, options: InstallOptions): Promise<PackageMetadata> {
  const registry = (options.registry ?? NPM_REGISTRY).replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? fetch;
  return (await (
    await download(fetchImpl, `${registry}/${engine.packageName.replace("/", "%2f")}`, `the metadata of ${engine.packageName}`)
  ).json()) as PackageMetadata;
}

/** Highest published release of the engine package that matches its range. */
export async function publishedEngineVersion(engine: KnownEngine, options: InstallOptions = {}): Promise<string | undefined> {
  const versions = (await readMetadata(engine, options)).versions ?? {};
  return highestMatching(Object.keys(versions), engine.versionRange);
}

/**
 * Installs the highest release of the engine package that matches its range into
 * `<storageDir>/<id>@<version>` and returns that directory.
 */
export async function installEngine(engine: KnownEngine, storageDir: string, options: InstallOptions = {}): Promise<string> {
  const registry = (options.registry ?? NPM_REGISTRY).replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? fetch;
  const metadata = await readMetadata(engine, options);
  const versions = metadata.versions ?? {};
  const version = highestMatching(Object.keys(versions), engine.versionRange);
  if (!version) {
    throw new Error(`${engine.packageName} has no published version matching ${engine.versionRange}.`);
  }
  const target = path.join(storageDir, `${engine.id}@${version}`);
  if (await exists(target)) {
    return target;
  }
  const dist = versions[version]?.dist;
  const integrity = dist?.integrity?.split(/\s+/).find((entry) => entry.startsWith("sha512-"));
  if (!dist?.tarball || !integrity) {
    throw new Error(`${engine.packageName}@${version} has no tarball with SHA-512 integrity.`);
  }
  const tarball = new Uint8Array(await (await download(fetchImpl, dist.tarball, `${engine.packageName}@${version}`)).arrayBuffer());
  if (`sha512-${createHash("sha512").update(tarball).digest("base64")}` !== integrity) {
    throw new Error(`The download of ${engine.packageName}@${version} does not match its integrity.`);
  }
  const files = readTar(gunzipSync(tarball));

  await mkdir(storageDir, { recursive: true });
  const temporary = await mkdtemp(path.join(storageDir, ".tmp-"));
  try {
    for (const file of files) {
      const destination = path.join(temporary, ...file.path.split("/"));
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, file.content);
    }
    checkManifest(engine, (await readEnginePackage(temporary)).manifest, `${engine.packageName}@${version}`);
    if (await exists(target)) {
      await rm(temporary, { recursive: true, force: true });
    } else {
      await rename(temporary, target);
    }
    return target;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}
