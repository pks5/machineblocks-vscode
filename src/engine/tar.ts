import * as path from "node:path";

export interface TarFile {
  /** Path below the package directory, with `/` separators. */
  path: string;
  content: Uint8Array;
}

const BLOCK = 512;
const decoder = new TextDecoder();

function field(header: Uint8Array, offset: number, length: number): string {
  const bytes = header.subarray(offset, offset + length);
  const end = bytes.indexOf(0);
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

function size(header: Uint8Array): number {
  if ((header[124]! & 0x80) !== 0) {
    throw new Error("The archive uses base-256 sizes, which are not supported.");
  }
  const text = field(header, 124, 12).trim();
  return text === "" ? 0 : parseInt(text, 8);
}

/** The `path` record of a PAX extended header. */
function paxPath(body: Uint8Array): string | undefined {
  let result: string | undefined;
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    if (space < 0) {
      break;
    }
    const length = Number(decoder.decode(body.subarray(offset, space)));
    if (!Number.isInteger(length) || length <= 0) {
      break;
    }
    const record = decoder.decode(body.subarray(space + 1, offset + length)).replace(/\n$/, "");
    const equals = record.indexOf("=");
    if (record.slice(0, equals) === "path") {
      result = record.slice(equals + 1);
    }
    offset += length;
  }
  return result;
}

/**
 * Regular files of an uncompressed tar archive below `prefix`, without the prefix. Entries
 * outside the prefix, links and other entry types are skipped; an entry whose path is absolute
 * or leaves the archive root fails.
 */
export function readTar(archive: Uint8Array, prefix = "package/"): TarFile[] {
  const files: TarFile[] = [];
  let offset = 0;
  let extendedPath: string | undefined;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const length = size(header);
    const type = String.fromCharCode(header[156]!);
    const body = archive.subarray(offset + BLOCK, offset + BLOCK + length);
    offset += BLOCK + Math.ceil(length / BLOCK) * BLOCK;
    if (type === "x") {
      extendedPath = paxPath(body) ?? extendedPath;
      continue;
    }
    if (type === "g") {
      continue;
    }
    if (type === "L") {
      extendedPath = field(body, 0, body.length);
      continue;
    }
    const ustarPrefix = field(header, 257, 6).startsWith("ustar") ? field(header, 345, 155) : "";
    const name = field(header, 0, 100);
    const entry = extendedPath ?? (ustarPrefix ? `${ustarPrefix}/${name}` : name);
    extendedPath = undefined;
    const normalized = path.posix.normalize(entry.replace(/\\/g, "/"));
    if (path.posix.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../")) {
      throw new Error(`The archive entry ${entry} leaves the package directory.`);
    }
    if ((type !== "0" && type !== "\0" && type !== "7") || !normalized.startsWith(prefix)) {
      continue;
    }
    files.push({ path: normalized.slice(prefix.length), content: body.slice() });
  }
  return files;
}
