import { FileSystemError, Uri, workspace } from "vscode";
import { collectScadFiles, type CollectedScad } from "@machineblocks/scad-renderer";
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

export async function fileExists(path: string): Promise<boolean> {
  try {
    await workspace.fs.stat(Uri.file(path));
    return true;
  } catch {
    return false;
  }
}

/** Collects a compiled .scad file with everything it uses. */
export function collectScad(scadPath: string): Promise<CollectedScad> {
  return collectScadFiles(toScadPath(scadPath), readWorkspaceFile);
}

/** Throws when the collected files cannot be rendered. */
export function assertRenderable(scadPath: string, collected: CollectedScad): CollectedScad {
  const problem = collectionProblem(scadPath, collected);
  if (problem) {
    throw new Error(problem);
  }
  return collected;
}
