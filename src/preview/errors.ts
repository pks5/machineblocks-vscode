import * as path from "node:path";
import type { CollectedScad, ScadReference } from "@machineblocks/scad-renderer";
import type { CompileReport } from "../compile/types";

const SHOWN = 3;

function location(file: string | undefined, line?: number): string {
  if (!file) {
    return "";
  }
  return line ? ` (${path.basename(file)}:${line})` : ` (${path.basename(file)})`;
}

function more(total: number): string {
  return total > SHOWN ? ` …and ${total - SHOWN} more; see the Problems view.` : "";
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
  return `Compiling ${subject} failed: ${details}${more(errors.length)}`;
}

function references(list: readonly ScadReference[]): string {
  return list
    .slice(0, SHOWN)
    .map((reference) => `${reference.reference}${location(reference.from, reference.line)}`)
    .join(", ");
}

/** Readable message when the collected files cannot be rendered, or undefined. */
export function collectionProblem(scadPath: string, collected: CollectedScad): string | undefined {
  const name = path.basename(scadPath);
  if (collected.limitExceeded) {
    const { limit, max, reference } = collected.limitExceeded;
    const what = limit === "maxFiles" ? `${max} files` : `${Math.round(max / 1048576)} MiB`;
    return `${name} uses more than ${what}; collection stopped at ${reference.reference}${location(reference.from, reference.line)}.`;
  }
  if (collected.missing.length > 0) {
    return `${name} uses files that do not exist: ${references(collected.missing)}.${more(collected.missing.length)}`;
  }
  return undefined;
}
