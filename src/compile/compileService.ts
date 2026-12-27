import * as path from "node:path";
import { knownEngine } from "../engine/catalog";
import { persistCompileOutput, selectedEngine } from "../settings";
import { CompileMemory, writeCompileOutput } from "./compileOutput";
import type { CompileOptions, CompileReport, Compiler, EngineChoice } from "./types";

/** One compile the add-on wants: a BML file, or a selector (FQN) on behalf of a BML file. */
export interface CompileJob {
  rootDir: string;
  file?: string;
  selector?: string;
  /** BML file that shows diagnostics without a usable source file. */
  owner: string;
}

export interface CompileOutcome {
  job: CompileJob;
  report: CompileReport;
}

export type OutcomeListener = (outcome: CompileOutcome) => void;

export interface CompileServiceOptions {
  /** The geometry engine to compile for; read when a compile starts and when memory is read. */
  engine?: () => EngineChoice;
  persistOutput?: () => boolean;
  writeOutput?: (report: CompileReport) => Promise<void>;
}

interface QueuedJob {
  job: CompileJob;
  waiters: Array<(outcome: CompileOutcome) => void>;
}

export function jobKey(job: Pick<CompileJob, "file" | "selector">): string {
  return job.file !== undefined ? `file:${path.resolve(job.file)}` : `selector:${job.selector}`;
}

function selectedEngineChoice(): EngineChoice {
  const { id, compileTarget } = knownEngine(selectedEngine());
  return { id, compileTarget };
}

function failedReport(job: CompileJob, target: string, message: string): CompileReport {
  return {
    success: false,
    target,
    rootDir: job.rootDir,
    written: false,
    files: [],
    diagnostics: [
      {
        severity: "error",
        code: "MACHINEBLOCKS_COMPILE_FAILED",
        message,
        source: { file: job.owner, line: 1, column: 1 },
        origin: "cli",
      },
    ],
  };
}

/** Compiles of one project: never in parallel, newer requests for the same file replace older ones. */
class ProjectQueue {
  private running: QueuedJob | undefined;
  private readonly pending = new Map<string, QueuedJob>();

  constructor(
    private readonly compiler: Compiler,
    private readonly engine: () => EngineChoice,
    private readonly onOutcome: (outcome: CompileOutcome) => Promise<void>,
  ) {}

  enqueue(job: CompileJob): Promise<CompileOutcome> {
    return new Promise((resolve) => {
      const key = jobKey(job);
      const queued = this.pending.get(key);
      if (queued) {
        queued.job = job;
        queued.waiters.push(resolve);
      } else {
        this.pending.set(key, { job, waiters: [resolve] });
      }
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return;
    }
    const next = this.pending.values().next().value as QueuedJob | undefined;
    if (!next) {
      return;
    }
    const key = jobKey(next.job);
    this.pending.delete(key);
    this.running = next;
    let report: CompileReport;
    let target = "";
    try {
      const engine = this.engine();
      target = engine.compileTarget;
      report = await this.compiler.compile(toOptions(next.job, engine));
    } catch (error) {
      report = failedReport(next.job, target, `Compiling failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.running = undefined;
    const newer = this.pending.get(key);
    if (newer) {
      // A newer request for the same file is waiting: this result is outdated.
      newer.waiters.push(...next.waiters);
    } else {
      const outcome = { job: next.job, report };
      await this.onOutcome(outcome);
      next.waiters.forEach((resolve) => resolve(outcome));
    }
    void this.pump();
  }
}

function toOptions(job: CompileJob, engine: EngineChoice): CompileOptions {
  return {
    rootDir: job.rootDir,
    engine,
    write: false,
    ...(job.file !== undefined ? { file: job.file } : { selector: job.selector }),
  };
}

function reportKey(target: string, job: Pick<CompileJob, "file" | "selector">): string {
  return `${target}|${jobKey(job)}`;
}

/** Schedules compiles per project and remembers the last report and in-memory output per target and job. */
export class CompileService {
  private readonly queues = new Map<string, ProjectQueue>();
  private readonly reports = new Map<string, CompileReport>();
  private readonly listeners = new Set<OutcomeListener>();
  private readonly memory = new CompileMemory();
  private readonly engine: () => EngineChoice;
  private readonly persistOutput: () => boolean;
  private readonly writeOutput: (report: CompileReport) => Promise<void>;

  constructor(
    private readonly compiler: Compiler,
    options: CompileServiceOptions = {},
  ) {
    this.engine = options.engine ?? selectedEngineChoice;
    this.persistOutput = options.persistOutput ?? persistCompileOutput;
    this.writeOutput = options.writeOutput ?? writeCompileOutput;
  }

  onDidCompile(listener: OutcomeListener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  compile(job: CompileJob): Promise<CompileOutcome> {
    const rootDir = path.resolve(job.rootDir);
    let queue = this.queues.get(rootDir);
    if (!queue) {
      queue = new ProjectQueue(this.compiler, this.engine, async (outcome) => {
        this.reports.set(reportKey(outcome.report.target, outcome.job), outcome.report);
        this.memory.remember(outcome.report);
        if (outcome.report.success && this.persistOutput()) {
          try {
            await this.writeOutput(outcome.report);
          } catch {
            // The preview still renders from memory when writing the files fails.
          }
        }
        this.listeners.forEach((listener) => listener(outcome));
      });
      this.queues.set(rootDir, queue);
    }
    return queue.enqueue(job);
  }

  /** Last report of the job for the selected engine's target. */
  lastReport(job: Pick<CompileJob, "file" | "selector">): CompileReport | undefined {
    return this.reports.get(reportKey(this.engine().compileTarget, job));
  }

  /** In-memory content of a compiled file, if a successful compile for the selected engine's target produced it. */
  content(filePath: string): string | undefined {
    return this.memory.content(this.engine().compileTarget, filePath);
  }

  isCompileOutputPath(filePath: string): boolean {
    return this.memory.isCompileOutputPath(filePath);
  }

  /** Writes the compile results held in memory for the selected engine's target. */
  async persistMemory(): Promise<void> {
    const target = this.engine().compileTarget;
    const files = this.memory.entries(target);
    if (files.length === 0) {
      return;
    }
    await this.writeOutput({
      success: true,
      target,
      rootDir: "",
      written: false,
      diagnostics: [],
      files: files.map((file) => ({
        path: file.absolutePath,
        absolutePath: file.absolutePath,
        rootFile: false,
        content: file.content,
      })),
    });
  }

  dispose(): void {
    this.compiler.dispose();
  }
}

/** Absolute path of the first output with this extension, for example ".scad". */
export function outputFile(report: CompileReport | undefined, extension: string): string | undefined {
  if (!report?.success) {
    return undefined;
  }
  return report.files.find((file) => !file.rootFile && file.absolutePath.endsWith(extension))
    ?.absolutePath;
}
