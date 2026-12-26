import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

export interface PackageFile {
  path: string;
  content: string | Uint8Array;
}

/** Files of an engine package whose host part prepares the first output file's path. */
export function enginePackageFiles(id = "openscad-wasm", version = "3.0.1", apiVersion = 1): PackageFile[] {
  return [
    {
      path: "package.json",
      content: JSON.stringify({
        name: "@machineblocks/geometry-engine-openscad-wasm",
        version,
        machineblocks: {
          geometryEngine: {
            id,
            displayName: "OpenSCAD WASM",
            apiVersion,
            compileTarget: "machineblocks-v3-scad",
            host: "./dist/host.cjs",
            webview: "./dist/webview.js",
          },
        },
      }),
    },
    {
      path: "dist/host.cjs",
      content: [
        "exports.host = {",
        "  prepareModel: async (output) => ({ payload: { entry: output.files[0] && output.files[0].path }, warnings: [] }),",
        "  preparePresets: async () => ({ payload: {}, warnings: [], parameterSets: [] }),",
        "};",
      ].join("\n"),
    },
    { path: "dist/webview.js", content: "" },
  ];
}

export async function writePackage(directory: string, files: PackageFile[] = enginePackageFiles()): Promise<string> {
  for (const file of files) {
    const destination = join(directory, file.path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, file.content);
  }
  return directory;
}

function header(name: string, size: number, type: string): Uint8Array {
  const block = new Uint8Array(512);
  const put = (text: string, offset: number) => block.set(new TextEncoder().encode(text), offset);
  put(name, 0);
  put("0000644\0", 100);
  put("0000000\0", 108);
  put("0000000\0", 116);
  put(`${size.toString(8).padStart(11, "0")}\0`, 124);
  put("00000000000\0", 136);
  put("        ", 148);
  put(type, 156);
  put("ustar\0", 257);
  put("00", 263);
  const sum = block.reduce((total, byte) => total + byte, 0);
  put(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

/** A tar archive with ustar headers; `pax` entries carry their path in a PAX record. */
export function tar(entries: Array<PackageFile & { type?: string; pax?: boolean }>): Uint8Array {
  const parts: Uint8Array[] = [];
  const pad = (content: Uint8Array) => {
    parts.push(content);
    if (content.length % 512 !== 0) {
      parts.push(new Uint8Array(512 - (content.length % 512)));
    }
  };
  for (const entry of entries) {
    const content = typeof entry.content === "string" ? new TextEncoder().encode(entry.content) : entry.content;
    if (entry.pax) {
      const body = ` path=${entry.path}\n`;
      let record = `${body.length}${body}`;
      record = `${record.length}${body}`;
      const paxBytes = new TextEncoder().encode(record);
      parts.push(header("PaxHeader", paxBytes.length, "x"));
      pad(paxBytes);
      parts.push(header("ignored", content.length, entry.type ?? "0"));
    } else {
      parts.push(header(entry.path, content.length, entry.type ?? "0"));
    }
    pad(content);
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((length, part) => length + part.length, 0);
  const archive = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    archive.set(part, offset);
    offset += part.length;
  }
  return archive;
}

/** An npm tarball: the files below `package/`, gzipped. */
export function npmTarball(files: PackageFile[] = enginePackageFiles()): Uint8Array {
  return gzipSync(tar(files.map((file) => ({ ...file, path: `package/${file.path}` }))));
}
