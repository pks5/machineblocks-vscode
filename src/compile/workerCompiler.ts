import { Worker } from "node:worker_threads";
import type {
  CompileOptions,
  CompileReport,
  CompileRequestMessage,
  CompileResponseMessage,
  Compiler,
} from "./types";

interface WorkerLike {
  postMessage(message: CompileRequestMessage): void;
  on(event: "message", listener: (message: CompileResponseMessage) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  terminate(): Promise<number>;
}

interface Pending {
  resolve(report: CompileReport): void;
  reject(error: Error): void;
}

export type CompileTiming = (options: CompileOptions, totalMs: number, workerMs: number) => void;

/** One long-lived worker_thread that runs compile requests in arrival order. */
export class WorkerCompiler implements Compiler {
  private worker: WorkerLike | undefined;
  private readonly pending = new Map<number, Pending & { start: number; options: CompileOptions }>();
  private nextId = 1;

  constructor(
    private readonly workerPath: string,
    private readonly onTiming: CompileTiming = () => {},
    private readonly createWorker: (path: string) => WorkerLike = (path) => new Worker(path),
  ) {}

  compile(options: CompileOptions): Promise<CompileReport> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, start: performance.now(), options });
      worker.postMessage({ id, options });
    });
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) {
      return this.worker;
    }
    const worker = this.createWorker(this.workerPath);
    worker.on("message", (message) => this.onMessage(message));
    worker.on("error", (error) => this.fail(worker, error));
    worker.on("exit", (code) => this.fail(worker, new Error(`The compile worker exited with code ${code}.`)));
    this.worker = worker;
    return worker;
  }

  private onMessage(message: CompileResponseMessage): void {
    const pending = this.pending.get(message.id);
    if (!pending) {
      return;
    }
    this.pending.delete(message.id);
    if ("error" in message) {
      pending.reject(new Error(message.error));
      return;
    }
    this.onTiming(pending.options, performance.now() - pending.start, message.elapsedMs);
    pending.resolve(message.report);
  }

  private fail(worker: WorkerLike, error: Error): void {
    if (this.worker !== worker) {
      return;
    }
    this.worker = undefined;
    const pending = [...this.pending.values()];
    this.pending.clear();
    pending.forEach((entry) => entry.reject(error));
  }

  dispose(): void {
    const worker = this.worker;
    this.worker = undefined;
    this.pending.forEach((entry) => entry.reject(new Error("The compile worker was stopped.")));
    this.pending.clear();
    void worker?.terminate();
  }
}
