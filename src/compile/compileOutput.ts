import * as path from "node:path";
import { Uri, workspace } from "vscode";
import type { CompileReport } from "./types";

/** Forward-slash absolute path, matching the SCAD collector. */
export function normalizeOutputPath(filePath: string): string {
  return path.resolve(filePath).replace(/\\/g, "/");
}

/** Writes every report file that carries content to its planned absolute path. */
export async function writeCompileOutput(report: CompileReport): Promise<void> {
  for (const file of report.files) {
    if (file.content === undefined) {
      continue;
    }
    const directory = path.dirname(file.absolutePath);
    await workspace.fs.createDirectory(Uri.file(directory));
    await workspace.fs.writeFile(Uri.file(file.absolutePath), new TextEncoder().encode(file.content));
  }
}

/** In-memory compile results, keyed by compile target and normalized absolute path. */
export class CompileMemory {
  private readonly contents = new Map<string, Map<string, string>>();
  private readonly outDirs = new Set<string>();

  remember(report: CompileReport): void {
    if (report.outDir) {
      this.outDirs.add(normalizeOutputPath(report.outDir));
    }
    if (!report.success) {
      return;
    }
    const contents = this.contents.get(report.target) ?? new Map<string, string>();
    this.contents.set(report.target, contents);
    for (const file of report.files) {
      if (file.content !== undefined) {
        contents.set(normalizeOutputPath(file.absolutePath), file.content);
      }
    }
  }

  content(target: string, filePath: string): string | undefined {
    return this.contents.get(target)?.get(normalizeOutputPath(filePath));
  }

  entries(target: string): Array<{ absolutePath: string; content: string }> {
    return [...(this.contents.get(target) ?? [])].map(([absolutePath, content]) => ({ absolutePath, content }));
  }

  /** Whether the path lies in an output directory of any target. */
  isCompileOutputPath(filePath: string): boolean {
    const normalized = normalizeOutputPath(filePath);
    for (const outDir of this.outDirs) {
      if (normalized === outDir || normalized.startsWith(`${outDir}/`)) {
        return true;
      }
    }
    return false;
  }
}
