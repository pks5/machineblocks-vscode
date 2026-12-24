import { describe, expect, it } from "vitest";
import { CompileService, jobKey, outputFile } from "../src/compile/compileService";
import { BLOCKS, OUT, ROOT, fakeCompiler, flush, output, report } from "./helpers";

const brick = { rootDir: ROOT, file: `${BLOCKS}/Brick.bml`, owner: `${BLOCKS}/Brick.bml` };
const plate = { rootDir: ROOT, file: `${BLOCKS}/Plate.bml`, owner: `${BLOCKS}/Plate.bml` };

describe("CompileService", () => {
  it("compiles with write: true and remembers the last report", async () => {
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick.scad`)] }));
    const service = new CompileService(compiler);
    const outcome = await service.compile(brick);
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: brick.file, write: true }]);
    expect(outcome.report.success).toBe(true);
    expect(service.lastReport(brick)).toBe(outcome.report);
    expect(outputFile(service.lastReport(brick), ".scad")).toBe(`${OUT}/Brick.scad`);
  });

  it("passes selectors through", async () => {
    const compiler = fakeCompiler();
    const service = new CompileService(compiler);
    await service.compile({ rootDir: ROOT, selector: "com.acme.examples.Brick", owner: brick.file });
    expect(compiler.calls).toEqual([{ rootDir: ROOT, selector: "com.acme.examples.Brick", write: true }]);
  });

  it("never runs two compiles of one project at the same time", async () => {
    const compiler = fakeCompiler();
    compiler.hold();
    const service = new CompileService(compiler);
    const first = service.compile(brick);
    const second = service.compile(plate);
    await flush();
    expect(compiler.calls).toHaveLength(1);
    compiler.release();
    await first;
    await flush();
    compiler.release();
    await second;
    expect(compiler.calls.map((call) => call.file)).toEqual([brick.file, plate.file]);
  });

  it("lets a newer request replace a pending one for the same file", async () => {
    const compiler = fakeCompiler();
    compiler.hold();
    const service = new CompileService(compiler);
    const running = service.compile(plate);
    const older = service.compile(brick);
    const newer = service.compile(brick);
    await flush();
    compiler.release();
    await Promise.all([running, older, newer]);
    expect(compiler.calls.map((call) => call.file)).toEqual([plate.file, brick.file]);
    expect(await older).toBe(await newer);
  });

  it("discards the result of a running compile when a newer one for the file waits", async () => {
    let run = 0;
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick-${++run}.scad`)] }));
    compiler.hold();
    const service = new CompileService(compiler);
    const seen: string[] = [];
    service.onDidCompile((outcome) => seen.push(outcome.report.files[0]!.absolutePath));
    const outdated = service.compile(brick);
    await flush();
    const current = service.compile(brick);
    compiler.release();
    await flush();
    compiler.release();
    const [a, b] = await Promise.all([outdated, current]);
    expect(a).toBe(b);
    expect(seen).toEqual([`${OUT}/Brick-2.scad`]);
  });

  it("runs different projects independently", async () => {
    const compiler = fakeCompiler();
    compiler.hold();
    const service = new CompileService(compiler);
    void service.compile(brick);
    void service.compile({ ...plate, rootDir: "/ws/other" });
    await flush();
    expect(compiler.calls).toHaveLength(2);
    compiler.release();
  });

  it("turns a crashed compile into a failed report on the owner file", async () => {
    const compiler = fakeCompiler(() => {
      throw new Error("worker died");
    });
    const service = new CompileService(compiler);
    const { report: failed } = await service.compile(brick);
    expect(failed.success).toBe(false);
    expect(failed.diagnostics[0]).toMatchObject({
      origin: "cli",
      message: "Compiling failed: worker died",
      source: { file: brick.file },
    });
  });

  it("ignores outputs of failed reports and disposes the compiler", () => {
    expect(outputFile(report({ success: false, files: [output(`${OUT}/Brick.scad`)] }), ".scad")).toBeUndefined();
    expect(outputFile(report({ files: [output(`${OUT}/Brick.scad.map`)] }), ".scad")).toBeUndefined();
    expect(outputFile(undefined, ".scad")).toBeUndefined();
    expect(jobKey({ selector: "a.B" })).toBe("selector:a.B");
    const compiler = fakeCompiler();
    const service = new CompileService(compiler);
    const listener = service.onDidCompile(() => {});
    listener.dispose();
    service.dispose();
    expect(compiler.dispose).toHaveBeenCalled();
  });
});
