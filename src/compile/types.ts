import type { CompileOptions, EngineChoice, MachineBlocksCompileReport } from "@machineblocks/cli";

/** The @machineblocks/cli report, with the binding plan of each compiled block file. */
export type CompileReport = MachineBlocksCompileReport;
export type { CompileOptions, EngineChoice };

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
