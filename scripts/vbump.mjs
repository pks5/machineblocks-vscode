#!/usr/bin/env node
/**
 * Bump or set the add-on version in package.json, package-lock.json and
 * MachineBlocksExtension.bml. Library.bml keeps its own library version.
 *
 * Usage:
 *   node scripts/vbump.mjs major|minor|patch|<x.y.z> [--dry-run]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE_JSON = join(ROOT, "package.json");
const PACKAGE_LOCK = join(ROOT, "package-lock.json");
const EXTENSION_BML = join(ROOT, "blocks/com/machineblocks/vscode/MachineBlocksExtension.bml");
const KINDS = new Set(["major", "minor", "patch"]);
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const BML_VERSION = /(<version type="type:Version">\s*<value>)([^<]+)(<\/value>)/;

function parseArgs(argv) {
  const opts = { kind: undefined, version: undefined, dryRun: false, help: false };
  for (const arg of argv) {
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (KINDS.has(arg)) {
      opts.kind = arg;
    } else if (SEMVER.test(arg)) {
      opts.version = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.kind && opts.version) {
    throw new Error("Pass either major|minor|patch or an explicit x.y.z version, not both");
  }
  return opts;
}

function parseSemver(version) {
  const match = SEMVER.exec(version);
  if (!match) {
    throw new Error(`Expected x.y.z version, got ${JSON.stringify(version)}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function bumpVersion(version, kind) {
  const parsed = parseSemver(version);
  if (kind === "major") {
    return `${parsed.major + 1}.0.0`;
  }
  if (kind === "minor") {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

function extensionVersion(source) {
  const match = BML_VERSION.exec(source);
  if (!match) {
    throw new Error("No MachineBlocksExtension version value");
  }
  return match[2];
}

function replaceExtensionVersion(source, to) {
  const next = source.replace(BML_VERSION, `$1${to}$3`);
  if (extensionVersion(next) !== to) {
    throw new Error(`Did not replace MachineBlocksExtension version with ${to}`);
  }
  return next;
}

function replacePackageVersion(source, to) {
  const pattern = /("version"\s*:\s*")([^"]*)(")/;
  if (!pattern.test(source)) {
    throw new Error('No "version" field in package.json');
  }
  return source.replace(pattern, `$1${to}$3`);
}

function bumpPackageLock(source, to) {
  const lock = JSON.parse(source);
  lock.version = to;
  if (lock.packages?.[""]) {
    lock.packages[""].version = to;
  }
  const indent = /^\{\n([ \t]+)"/.exec(source)?.[1] ?? 2;
  return `${JSON.stringify(lock, null, indent)}${source.endsWith("\n") ? "\n" : ""}`;
}

function rel(file) {
  return relative(ROOT, file);
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  if (opts.help || (!opts.kind && !opts.version)) {
    console.log(`Usage: node scripts/vbump.mjs major|minor|patch|<x.y.z> [--dry-run]

  major   0.4.2 → 1.0.0
  minor   0.4.2 → 0.5.0
  patch   0.4.2 → 0.4.3
  x.y.z   set an explicit version (also re-syncs drifted versions)`);
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const pkgSource = readFileSync(PACKAGE_JSON, "utf8");
  const pkg = JSON.parse(pkgSource);
  const current = pkg.version;
  parseSemver(current);

  const bmlSource = readFileSync(EXTENSION_BML, "utf8");
  const bmlVersion = extensionVersion(bmlSource);

  if (opts.kind && bmlVersion !== current) {
    throw new Error(
      `Versions are not in sync:\n  ${current}  ${rel(PACKAGE_JSON)}\n  ${bmlVersion}  ${rel(EXTENSION_BML)}\n` +
        "Set an explicit version first, e.g. npm run vbump -- 0.4.2",
    );
  }

  const next = opts.version ?? bumpVersion(current, opts.kind);
  parseSemver(next);
  const label = opts.kind ? `vbump:${opts.kind}` : "vbump";
  const from = bmlVersion === current ? current : `${current} / ${bmlVersion}`;

  console.log(`${opts.dryRun ? "Dry run: " : ""}${label}  ${from} → ${next}`);
  console.log(`  ${rel(PACKAGE_JSON)}`);
  console.log(`  ${rel(PACKAGE_LOCK)}`);
  console.log(`  ${rel(EXTENSION_BML)}`);
  if (opts.dryRun) {
    return;
  }

  writeFileSync(PACKAGE_JSON, replacePackageVersion(pkgSource, next));
  writeFileSync(PACKAGE_LOCK, bumpPackageLock(readFileSync(PACKAGE_LOCK, "utf8"), next));
  writeFileSync(EXTENSION_BML, replaceExtensionVersion(bmlSource, next));
  console.log(`Done. ${from} → ${next}`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
