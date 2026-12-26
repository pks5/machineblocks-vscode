import * as path from "node:path";
import {
  Diagnostic,
  DiagnosticSeverity,
  Range,
  Uri,
  type DiagnosticCollection,
} from "vscode";
import type { EngineMessage } from "@machineblocks/geometry-engine";
import type { CompileOutcome } from "./compileService";
import { jobKey } from "./compileService";

export const DIAGNOSTIC_COLLECTION = "machineblocks";
/** CompileReport origins the BlockML language server does not report. */
export const REPORTED_ORIGINS: readonly string[] = ["target", "cli"];

type CompileDiagnostic = CompileOutcome["report"]["diagnostics"][number];

const COMPILE_SEVERITY: Record<CompileDiagnostic["severity"], DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
  recommendation: DiagnosticSeverity.Hint,
};

const ENGINE_SEVERITY: Record<EngineMessage["severity"], DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
};

function position(line: number | undefined, column = 1): [number, number] {
  return [Math.max(0, (line ?? 1) - 1), Math.max(0, column - 1)];
}

/** Owns the "machineblocks" DiagnosticCollection; each producer replaces only its own entries. */
export class AddonDiagnostics {
  private readonly byFile = new Map<string, Map<string, Diagnostic[]>>();

  constructor(private readonly collection: DiagnosticCollection) {}

  /**
   * Diagnostics of one compile; replaces those of the previous compile of the same job. A compile
   * of a file also replaces what other compiles reported on that file: it saw its current text.
   */
  setCompileOutcome({ job, report }: CompileOutcome): void {
    const entries = new Map<string, Diagnostic[]>();
    for (const item of report.diagnostics) {
      if (!item.origin || !REPORTED_ORIGINS.includes(item.origin)) {
        continue;
      }
      // Usage errors point at a directory (the project root); show them on the BML file.
      const file =
        item.source?.file && path.extname(item.source.file) !== "" ? item.source.file : job.owner;
      const [line, column] = position(item.source?.line, item.source?.column);
      const [endLine, endColumn] =
        item.source?.endLine !== undefined
          ? position(item.source.endLine, item.source.endColumn)
          : [line, column];
      const diagnostic = new Diagnostic(
        new Range(line, column, endLine, endColumn),
        item.message,
        COMPILE_SEVERITY[item.severity] ?? DiagnosticSeverity.Error,
      );
      diagnostic.source = DIAGNOSTIC_COLLECTION;
      diagnostic.code = item.code;
      entries.set(file, [...(entries.get(file) ?? []), diagnostic]);
    }
    if (job.file) {
      this.dropCompileEntries(path.resolve(job.file));
    }
    this.replace(`compile:${jobKey(job)}`, entries);
  }

  private dropCompileEntries(file: string): void {
    for (const [known, producers] of this.byFile) {
      if (path.resolve(known) !== file) {
        continue;
      }
      for (const producer of [...producers.keys()]) {
        if (producer.startsWith("compile:")) {
          producers.delete(producer);
        }
      }
      this.publish(known);
    }
  }

  /** Render diagnostics of one preview's geometry engine, with real file paths. */
  setEngineDiagnostics(
    previewUri: string,
    engineId: string,
    diagnostics: readonly EngineMessage[],
    fallbackFile: string,
  ): void {
    const entries = new Map<string, Diagnostic[]>();
    for (const item of diagnostics) {
      const file = item.file && path.isAbsolute(item.file) ? item.file : fallbackFile;
      const [line] = position(item.line);
      const diagnostic = new Diagnostic(
        new Range(line, 0, line, 0),
        item.message,
        ENGINE_SEVERITY[item.severity] ?? DiagnosticSeverity.Error,
      );
      diagnostic.source = engineId;
      entries.set(file, [...(entries.get(file) ?? []), diagnostic]);
    }
    this.replace(`engine:${previewUri}`, entries);
  }

  clearEngineDiagnostics(previewUri: string): void {
    this.replace(`engine:${previewUri}`, new Map());
  }

  private replace(producer: string, entries: Map<string, Diagnostic[]>): void {
    const touched = new Set<string>(entries.keys());
    for (const [file, producers] of this.byFile) {
      if (producers.delete(producer)) {
        touched.add(file);
      }
    }
    for (const [file, diagnostics] of entries) {
      let producers = this.byFile.get(file);
      if (!producers) {
        producers = new Map();
        this.byFile.set(file, producers);
      }
      producers.set(producer, diagnostics);
    }
    touched.forEach((file) => this.publish(file));
  }

  /** Shows the entries of all producers of a file; equal entries of several compiles once. */
  private publish(file: string): void {
    const producers = this.byFile.get(file);
    const seen = new Set<string>();
    const all = (producers ? [...producers.values()].flat() : []).filter((diagnostic) => {
      const { start, end } = diagnostic.range;
      const key = [diagnostic.source, diagnostic.code, diagnostic.severity, diagnostic.message, start.line, start.character, end.line, end.character].join("\u0000");
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    if (all.length === 0) {
      this.byFile.delete(file);
      this.collection.delete(Uri.file(file));
    } else {
      this.collection.set(Uri.file(file), all);
    }
  }

  dispose(): void {
    this.collection.dispose();
  }
}
