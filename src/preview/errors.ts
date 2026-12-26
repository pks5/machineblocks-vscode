import * as path from "node:path";
import type { CompileReport } from "../compile/types";

const SHOWN = 3;

function location(file: string | undefined, line?: number): string {
  if (!file) {
    return "";
  }
  return line ? ` (${path.basename(file)}:${line})` : ` (${path.basename(file)})`;
}

/** Readable message for a failed CompileReport. */
export function compileFailureMessage(subject: string, report: CompileReport): string {
  const errors = report.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length === 0) {
    return `Compiling ${subject} failed without an error message.`;
  }
  const details = errors
    .slice(0, SHOWN)
    .map((error) => `${error.message}${location(error.source?.file, error.source?.line)}`)
    .join(" ");
  const more = errors.length > SHOWN ? ` …and ${errors.length - SHOWN} more; see the Problems view.` : "";
  return `Compiling ${subject} failed: ${details}${more}`;
}
