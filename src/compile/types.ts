import type { CompileOptions, CompileReport } from "@machineblocks/cli";

export type { CompileOptions, CompileReport };

/** Runs @machineblocks/cli compile somewhere off the extension host thread. */
export interface Compiler {
  compile(options: CompileOptions): Promise<CompileReport>;
  dispose(): void;
}

export interface CompileRequestMessage {
  id: number;
  options: CompileOptions;
}

export type CompileResponseMessage =
  | { id: number; report: CompileReport; elapsedMs: number }
  | { id: number; error: string };
