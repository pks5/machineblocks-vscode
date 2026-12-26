import { FileSystemError, Uri, workspace } from "vscode";
import { collectScadFiles, type CollectedScad } from "@machineblocks/scad-renderer";
import type { CompileService } from "../compile/compileService";
import { persistCompileOutput } from "../settings";
import { collectionProblem } from "./errors";

/** Forward-slash absolute path, as collectScadFiles expects on every platform. */
export function toScadPath(fsPath: string): string {
  return fsPath.replace(/\\/g, "/");
}

/**
 * File bytes as a plain Uint8Array: the extension host returns Node.js Buffers, which do not
 * arrive in the webview as Uint8Array.
 */
export async function readWorkspaceFile(path: string): Promise<Uint8Array | undefined> {
  try {
    const bytes = await workspace.fs.readFile(Uri.file(path));
    return bytes.constructor === Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch (error) {
    if (error instanceof FileSystemError && error.code === "FileNotFound") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Reads compile output from memory first. Library files still come from the filesystem.
 * When persist is off, files under the compile output directory are not read from disk.
 */
export function compileOutputReader(
  compiler: CompileService,
  persist: () => boolean = persistCompileOutput,
): (path: string) => Promise<string | Uint8Array | undefined> {
  return async (filePath) => {
    const memory = compiler.content(filePath);
    if (memory !== undefined) {
      return memory;
    }
    if (!persist() && compiler.isCompileOutputPath(filePath)) {
      return undefined;
    }
    return readWorkspaceFile(filePath);
  };
}

/** Collects a compiled entry file with everything it uses. */
export function collectScad(
  scadPath: string,
  readFile: (path: string) => Promise<string | Uint8Array | undefined> = readWorkspaceFile,
): Promise<CollectedScad> {
  return collectScadFiles(toScadPath(scadPath), readFile);
}

/** Throws when the collected files cannot be rendered. */
export function assertRenderable(scadPath: string, collected: CollectedScad): CollectedScad {
  const problem = collectionProblem(scadPath, collected);
  if (problem) {
    throw new Error(problem);
  }
  return collected;
}
