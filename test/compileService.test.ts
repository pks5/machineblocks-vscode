import { describe, expect, it } from "vitest";
import { CompileService, jobKey, outputFile } from "../src/compile/compileService";
import { writeCompileOutput } from "../src/compile/compileOutput";
import { files, mock } from "./mocks/vscode";
import { BLOCKS, ENGINE, OUT, ROOT, fakeCompiler, flush, output, report } from "./helpers";

const brick = { rootDir: ROOT, file: `${BLOCKS}/Brick.bml`, owner: `${BLOCKS}/Brick.bml` };
const plate = { rootDir: ROOT, file: `${BLOCKS}/Plate.bml`, owner: `${BLOCKS}/Plate.bml` };

describe("writeCompileOutput", () => {
  it("writes files that carry content and skips the others", async () => {
    mock.reset();
    await writeCompileOutput(
      report({
        files: [output(`${OUT}/Brick.scad`, "brick();\n"), output(`${OUT}/Brick.scad.map`)],
      }),
    );
    expect(new TextDecoder().decode(files.get(`${OUT}/Brick.scad`))).toBe("brick();\n");
    expect(files.has(`${OUT}/Brick.scad.map`)).toBe(false);
  });
});

describe("CompileService", () => {
  it("compiles with write: false, remembers the report, and keeps file contents in memory", async () => {
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick.scad`, "brick();\n")] }));
    const written: string[] = [];
    const service = new CompileService(compiler, {
      persistOutput: () => true,
      writeOutput: async (result) => {
        written.push(...result.files.map((file) => file.absolutePath));
      },
    });
    const outcome = await service.compile(brick);
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: brick.file, engine: ENGINE, write: false }]);
    expect(outcome.report.success).toBe(true);
    expect(service.lastReport(brick)).toBe(outcome.report);
    expect(outputFile(service.lastReport(brick), ".scad")).toBe(`${OUT}/Brick.scad`);
    expect(service.content(`${OUT}/Brick.scad`)).toBe("brick();\n");
    expect(written).toEqual([`${OUT}/Brick.scad`]);
  });

  it("keeps the compile in memory only when persist is off", async () => {
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick.scad`, "brick();\n")] }));
    const writeOutput = async () => {
      throw new Error("must not write");
    };
    const service = new CompileService(compiler, { persistOutput: () => false, writeOutput });
    await service.compile(brick);
    expect(service.content(`${OUT}/Brick.scad`)).toBe("brick();\n");
    expect(service.isCompileOutputPath(`${OUT}/Brick.scad`)).toBe(true);
    expect(service.isCompileOutputPath(`${ROOT}/blocks/Brick.bml`)).toBe(false);
  });

  it("compiles for the selected engine and keeps the results of each target apart", async () => {
    const path = `${OUT}/Brick.txt`;
    const compiler = fakeCompiler(({ engine }) => {
      const { compileTarget } = engine as typeof ENGINE;
      return report({ target: compileTarget, files: [output(path, compileTarget)] });
    });
    const other = { id: "other", compileTarget: "other-target" };
    const written: string[] = [];
    let engine = ENGINE;
    const service = new CompileService(compiler, {
      engine: () => engine,
      persistOutput: () => false,
      writeOutput: async (result) => {
        written.push(...result.files.map((file) => `${result.target}: ${file.content}`));
      },
    });
    const first = await service.compile(brick);

    engine = other;
    expect(service.lastReport(brick)).toBeUndefined();
    expect(service.content(path)).toBeUndefined();
    await service.compile(brick);
    expect(compiler.calls.map((call) => call.engine)).toEqual([ENGINE, other]);
    expect(service.content(path)).toBe("other-target");
    await service.persistMemory();
    expect(written).toEqual(["other-target: other-target"]);

    engine = ENGINE;
    expect(service.lastReport(brick)).toBe(first.report);
    expect(service.content(path)).toBe("machineblocks-v3-scad");
  });

  it("reports an unknown engine without compiling", async () => {
    mock.reset();
    mock.setConfiguration("machineblocks.geometryEngine", "native");
    const compiler = fakeCompiler();
    const service = new CompileService(compiler, { persistOutput: () => false });
    const { report: failed } = await service.compile(brick);
    expect(compiler.calls).toEqual([]);
    expect(failed.success).toBe(false);
    expect(failed.diagnostics[0]!.message).toBe(
      'Compiling failed: The geometry engine "native" is unknown. Known engines: openscad-wasm.',
    );
    mock.reset();
  });

  it("passes selectors through", async () => {
    const compiler = fakeCompiler();
    const service = new CompileService(compiler, { persistOutput: () => false });
    await service.compile({ rootDir: ROOT, selector: "com.acme.examples.Brick", owner: brick.file });
    expect(compiler.calls).toEqual([{ rootDir: ROOT, selector: "com.acme.examples.Brick", engine: ENGINE, write: false }]);
  });

  it("never runs two compiles of one project at the same time", async () => {
    const compiler = fakeCompiler();
    compiler.hold();
    const service = new CompileService(compiler, { persistOutput: () => false });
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
    const service = new CompileService(compiler, { persistOutput: () => false });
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
    const service = new CompileService(compiler, { persistOutput: () => false });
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
    const service = new CompileService(compiler, { persistOutput: () => false });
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
    const service = new CompileService(compiler, { persistOutput: () => false });
    const { report: failed } = await service.compile(brick);
    expect(failed.success).toBe(false);
    expect(failed.diagnostics[0]).toMatchObject({
      origin: "cli",
      message: "Compiling failed: worker died",
      source: { file: brick.file },
    });
  });

  it("keeps memory when writing persisted files fails", async () => {
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick.scad`, "brick();\n")] }));
    const service = new CompileService(compiler, {
      persistOutput: () => true,
      writeOutput: async () => {
        throw new Error("disk full");
      },
    });
    await service.compile(brick);
    expect(service.content(`${OUT}/Brick.scad`)).toBe("brick();\n");
  });

  it("does nothing when persistMemory has no files", async () => {
    const writeOutput = async () => {
      throw new Error("must not write");
    };
    const service = new CompileService(fakeCompiler(), { persistOutput: () => false, writeOutput });
    await service.persistMemory();
  });

  it("persists the in-memory compile on request", async () => {
    const compiler = fakeCompiler(() => report({ files: [output(`${OUT}/Brick.scad`, "brick();\n")] }));
    const written: string[] = [];
    const service = new CompileService(compiler, {
      persistOutput: () => false,
      writeOutput: async (result) => {
        written.push(...result.files.map((file) => file.content ?? ""));
      },
    });
    await service.compile(brick);
    await service.persistMemory();
    expect(written).toEqual(["brick();\n"]);
  });

  it("ignores outputs of failed reports and disposes the compiler", () => {
    expect(outputFile(report({ success: false, files: [output(`${OUT}/Brick.scad`)] }), ".scad")).toBeUndefined();
    expect(outputFile(report({ files: [output(`${OUT}/Brick.scad.map`)] }), ".scad")).toBeUndefined();
    expect(outputFile(undefined, ".scad")).toBeUndefined();
    expect(jobKey({ selector: "a.B" })).toBe("selector:a.B");
    const compiler = fakeCompiler();
    const service = new CompileService(compiler, { persistOutput: () => false });
    const listener = service.onDidCompile(() => {});
    listener.dispose();
    service.dispose();
    expect(compiler.dispose).toHaveBeenCalled();
  });
});
