import { beforeEach, describe, expect, it } from "vitest";
import { AddonDiagnostics } from "../src/compile/diagnostics";
import { DiagnosticSeverity, MockDiagnosticCollection, Range } from "./mocks/vscode";
import { BLOCKS, ROOT, error, report } from "./helpers";

const brick = `${BLOCKS}/Brick.bml`;
const job = { rootDir: ROOT, file: brick, owner: brick };

describe("AddonDiagnostics", () => {
  let collection: MockDiagnosticCollection;
  let diagnostics: AddonDiagnostics;

  beforeEach(() => {
    collection = new MockDiagnosticCollection("machineblocks");
    diagnostics = new AddonDiagnostics(collection as never);
  });

  it("reports only target and cli diagnostics, by source file", () => {
    diagnostics.setCompileOutcome({
      job,
      report: report({
        success: false,
        diagnostics: [
          error("bad output path", brick, "target", 4),
          error("parse error", brick, "validate"),
          error("library missing", brick, "bootstrap"),
          { ...error("usage", ROOT, "cli"), severity: "warning" },
          { ...error("base", `${BLOCKS}/Base.bml`, "target"), severity: "recommendation" },
          { ...error("no origin", brick), origin: undefined },
        ],
      }),
    });
    const onBrick = collection.get({ fsPath: brick } as never)!;
    expect(onBrick.map((d) => d.message)).toEqual(["bad output path", "usage"]);
    expect(onBrick[0]!.range).toEqual(new Range(3, 1, 3, 1));
    expect(onBrick[0]!.severity).toBe(DiagnosticSeverity.Error);
    expect(onBrick[0]!.source).toBe("machineblocks");
    expect(onBrick[0]!.code).toBe("MB_TEST");
    expect(onBrick[1]!.severity).toBe(DiagnosticSeverity.Warning);
    expect(collection.get({ fsPath: `${BLOCKS}/Base.bml` } as never)![0]!.severity).toBe(DiagnosticSeverity.Hint);
  });

  it("uses end positions when the compiler gives them", () => {
    const item = error("span", brick);
    diagnostics.setCompileOutcome({
      job,
      report: report({ diagnostics: [{ ...item, source: { ...item.source, endLine: 5, endColumn: 9 } }] }),
    });
    expect(collection.get({ fsPath: brick } as never)![0]!.range).toEqual(new Range(2, 1, 4, 8));
  });

  it("replaces the diagnostics of the previous compile of the same job", () => {
    diagnostics.setCompileOutcome({ job, report: report({ diagnostics: [error("old", brick)] }) });
    diagnostics.setCompileOutcome({ job, report: report() });
    expect(collection.entries.size).toBe(0);
  });

  it("shows an error reported by several compiles once", () => {
    const selectorJob = { rootDir: ROOT, selector: "com.acme.examples.Brick", owner: `${BLOCKS}/BrickPresets.bml` };
    diagnostics.setCompileOutcome({ job, report: report({ diagnostics: [error("bad", brick)] }) });
    diagnostics.setCompileOutcome({ job: selectorJob, report: report({ diagnostics: [error("bad", brick), error("other", brick)] }) });
    expect(collection.get({ fsPath: brick } as never)!.map((d) => d.message)).toEqual(["bad", "other"]);
  });

  it("lets a compile of a file replace what other compiles reported on it", () => {
    const selectorJob = { rootDir: ROOT, selector: "com.acme.examples.Brick", owner: `${BLOCKS}/BrickPresets.bml` };
    const scad = `${ROOT}/scad/Brick.scad`;
    diagnostics.setCompileOutcome({ job: selectorJob, report: report({ diagnostics: [error("stale", brick)] }) });
    diagnostics.setEngineDiagnostics("file:///preview", "openscad-wasm", [{ severity: "warning", message: "scad", file: brick, line: 1 }], brick);
    diagnostics.setCompileOutcome({ job: { rootDir: ROOT, file: scad, owner: scad }, report: report() });
    diagnostics.setCompileOutcome({ job, report: report() });
    expect(collection.get({ fsPath: brick } as never)!.map((d) => d.message)).toEqual(["scad"]);
    diagnostics.clearEngineDiagnostics("file:///preview");
    expect(collection.entries.size).toBe(0);
  });

  it("keeps compile and geometry engine diagnostics of one file apart", () => {
    const scad = `${ROOT}/scad/Brick.scad`;
    diagnostics.setCompileOutcome({ job, report: report({ diagnostics: [error("compile", scad)] }) });
    diagnostics.setEngineDiagnostics("file:///preview", "openscad-wasm", [
      { severity: "warning", message: "scad warning", file: scad, line: 7 },
      { severity: "error", message: "no file", line: undefined },
      { severity: "info", message: "relative", file: "/project/x.scad".slice(1), line: 2 },
    ], brick);
    expect(collection.get({ fsPath: scad } as never)!.map((d) => d.message)).toEqual(["compile", "scad warning"]);
    const scadWarning = collection.get({ fsPath: scad } as never)![1]!;
    expect(scadWarning.range).toEqual(new Range(6, 0, 6, 0));
    expect(scadWarning.source).toBe("openscad-wasm");
    expect(collection.get({ fsPath: brick } as never)!.map((d) => d.severity)).toEqual([
      DiagnosticSeverity.Error,
      DiagnosticSeverity.Information,
    ]);
    diagnostics.clearEngineDiagnostics("file:///preview");
    expect(collection.get({ fsPath: scad } as never)!.map((d) => d.message)).toEqual(["compile"]);
    expect(collection.get({ fsPath: brick } as never)).toBeUndefined();
    diagnostics.dispose();
    expect(collection.dispose).toHaveBeenCalled();
  });
});
