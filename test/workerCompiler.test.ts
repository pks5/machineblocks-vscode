import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { handleCompileRequest } from "../src/compile/compileWorker";
import type { CompileRequestMessage, CompileResponseMessage } from "../src/compile/types";
import { WorkerCompiler } from "../src/compile/workerCompiler";
import { ROOT, report } from "./helpers";

class FakeWorker extends EventEmitter {
  readonly posted: CompileRequestMessage[] = [];
  terminate = vi.fn(async () => 0);
  postMessage(message: CompileRequestMessage): void {
    this.posted.push(message);
  }
  reply(message: CompileResponseMessage): void {
    this.emit("message", message);
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const timing = vi.fn();
  const compiler = new WorkerCompiler("/ext/out/compileWorker.js", timing, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  return { compiler, workers, timing };
}

const options = { rootDir: ROOT, file: "a.bml", write: true };

describe("WorkerCompiler", () => {
  it("posts requests to one worker and resolves them by id", async () => {
    const { compiler, workers, timing } = setup();
    const first = compiler.compile(options);
    const second = compiler.compile({ ...options, file: "b.bml" });
    expect(workers).toHaveLength(1);
    const [a, b] = workers[0]!.posted;
    workers[0]!.reply({ id: b!.id, report: report({ success: false }), elapsedMs: 5 });
    workers[0]!.reply({ id: a!.id, report: report(), elapsedMs: 7 });
    workers[0]!.reply({ id: 999, report: report(), elapsedMs: 1 });
    expect((await first).success).toBe(true);
    expect((await second).success).toBe(false);
    expect(timing).toHaveBeenCalledWith(options, expect.any(Number), 7);
  });

  it("rejects with the worker's error message", async () => {
    const { compiler, workers } = setup();
    const result = compiler.compile(options);
    workers[0]!.reply({ id: workers[0]!.posted[0]!.id, error: "Cannot find package" });
    await expect(result).rejects.toThrow("Cannot find package");
  });

  it("rejects pending requests when the worker fails and starts a new one", async () => {
    const { compiler, workers } = setup();
    const result = compiler.compile(options);
    workers[0]!.emit("error", new Error("boom"));
    await expect(result).rejects.toThrow("boom");
    workers[0]!.emit("exit", 1);
    const next = compiler.compile(options);
    expect(workers).toHaveLength(2);
    workers[1]!.emit("exit", 1);
    await expect(next).rejects.toThrow("exited with code 1");
  });

  it("terminates the worker on dispose", async () => {
    const { compiler, workers } = setup();
    const result = compiler.compile(options);
    compiler.dispose();
    await expect(result).rejects.toThrow("stopped");
    expect(workers[0]!.terminate).toHaveBeenCalled();
    compiler.dispose();
  });
});

describe("handleCompileRequest", () => {
  it("returns the report and the time spent", async () => {
    const compile = vi.fn(async () => report());
    const response = await handleCompileRequest({ id: 4, options }, async () => compile);
    expect(compile).toHaveBeenCalledWith(options);
    expect(response).toMatchObject({ id: 4, report: { success: true } });
    expect((response as { elapsedMs: number }).elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it("returns loader errors as messages", async () => {
    const failing = async () => {
      throw new Error("no cli");
    };
    expect(await handleCompileRequest({ id: 1, options }, failing)).toEqual({ id: 1, error: "no cli" });
    const throwsText = async () => {
      throw "text";
    };
    expect(await handleCompileRequest({ id: 2, options }, throwsText)).toEqual({ id: 2, error: "text" });
  });
});
