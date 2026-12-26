import { FileSystemError, Uri, workspace } from "vscode";
import type { EngineFileReader } from "@machineblocks/geometry-engine";
import type { CompileService } from "../compile/compileService";
import { persistCompileOutput } from "../settings";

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
): EngineFileReader {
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
