import * as path from "node:path";
import type { CompileOptions, CompileReport, Compiler } from "./types";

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

interface QueuedJob {
  job: CompileJob;
  waiters: Array<(outcome: CompileOutcome) => void>;
}

export function jobKey(job: Pick<CompileJob, "file" | "selector">): string {
  return job.file !== undefined ? `file:${path.resolve(job.file)}` : `selector:${job.selector}`;
}

function failedReport(job: CompileJob, message: string): CompileReport {
  return {
    success: false,
    target: "machineblocks-v3-scad",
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
    private readonly onOutcome: OutcomeListener,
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
    try {
      report = await this.compiler.compile(toOptions(next.job));
    } catch (error) {
      report = failedReport(next.job, `Compiling failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.running = undefined;
    const newer = this.pending.get(key);
    if (newer) {
      // A newer request for the same file is waiting: this result is outdated.
      newer.waiters.push(...next.waiters);
    } else {
      const outcome = { job: next.job, report };
      this.onOutcome(outcome);
      next.waiters.forEach((resolve) => resolve(outcome));
    }
    void this.pump();
  }
}

function toOptions(job: CompileJob): CompileOptions {
  return {
    rootDir: job.rootDir,
    write: true,
    ...(job.file !== undefined ? { file: job.file } : { selector: job.selector }),
  };
}

/** Schedules compiles per project and remembers the last report of every file and selector. */
export class CompileService {
  private readonly queues = new Map<string, ProjectQueue>();
  private readonly reports = new Map<string, CompileReport>();
  private readonly listeners = new Set<OutcomeListener>();

  constructor(private readonly compiler: Compiler) {}

  onDidCompile(listener: OutcomeListener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  compile(job: CompileJob): Promise<CompileOutcome> {
    const rootDir = path.resolve(job.rootDir);
    let queue = this.queues.get(rootDir);
    if (!queue) {
      queue = new ProjectQueue(this.compiler, (outcome) => {
        this.reports.set(jobKey(outcome.job), outcome.report);
        this.listeners.forEach((listener) => listener(outcome));
      });
      this.queues.set(rootDir, queue);
    }
    return queue.enqueue(job);
  }

  lastReport(job: Pick<CompileJob, "file" | "selector">): CompileReport | undefined {
    return this.reports.get(jobKey(job));
  }

  dispose(): void {
    this.compiler.dispose();
  }
}

/** Absolute path of the first written output with this extension, for example ".scad". */
export function outputFile(report: CompileReport | undefined, extension: string): string | undefined {
  if (!report?.success) {
    return undefined;
  }
  return report.files.find((file) => !file.rootFile && file.absolutePath.endsWith(extension))
    ?.absolutePath;
}
