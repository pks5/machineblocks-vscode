import { describe, expect, it, vi } from "vitest";
import type { MeshModel } from "@machineblocks/geometry-engine";
import type { PreviewRenderContext, SaveFileOptions } from "../src/blockmlApi";
import { PreviewController, choosePreset } from "../src/webview/controller";
import { parametersKeyOf, renderFailure } from "../src/webview/GeometryPreview";
import { DOWNLOAD_3MF, DOWNLOAD_STL, fileBaseName, runExport } from "../src/webview/exportActions";

const triangle: MeshModel = { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) };

function fakeContext(saved: string | undefined = "file:///ws/Brick.stl") {
  let state: unknown;
  const context: PreviewRenderContext & { posted: unknown[] } = {
    posted: [],
    revealSource: vi.fn(),
    getState: <T,>() => state as T,
    setState: vi.fn((next: unknown) => {
      state = next;
    }),
    postMessage: vi.fn((message: unknown) => context.posted.push(message)),
    onMessage: vi.fn(),
    onAction: vi.fn(),
    saveFile: vi.fn(async (_options: SaveFileOptions) => saved),
  };
  return context;
}

describe("runExport", () => {
  it("saves binary STL with the block name and an STL filter", async () => {
    const saveFile = vi.fn(async (_options: SaveFileOptions) => "file:///ws/Brick.stl");
    const result = await runExport(DOWNLOAD_STL, { blockName: "Brick", rendered: { model: triangle }, rendering: false }, saveFile);
    expect(result).toEqual({ kind: "saved", uri: "file:///ws/Brick.stl" });
    const options = saveFile.mock.calls[0]![0];
    expect(options.suggestedName).toBe("Brick.stl");
    expect(options.filters).toEqual({ STL: ["stl"] });
    expect((options.data as Uint8Array).byteLength).toBe(84 + 50);
  });

  it("saves 3MF of the selected preset with its title", async () => {
    const saveFile = vi.fn(async (_options: SaveFileOptions) => undefined);
    const result = await runExport(
      DOWNLOAD_3MF,
      { blockName: "Brick", presetName: "Brick 2x2", rendered: { model: triangle, presetName: "Brick 2x2" }, rendering: false },
      saveFile,
    );
    expect(result).toEqual({ kind: "cancelled" });
    const options = saveFile.mock.calls[0]![0];
    expect(options.suggestedName).toBe("Brick - Brick 2x2.3mf");
    expect(options.filters).toEqual({ "3MF": ["3mf"] });
    const text = new TextDecoder().decode(options.data as Uint8Array);
    expect(text).toContain('<metadata name="Title">Brick - Brick 2x2</metadata>');
  });

  it("refuses to download without a model, while rendering, or for another preset", async () => {
    const saveFile = vi.fn(async () => "x");
    expect(await runExport(DOWNLOAD_STL, { blockName: "B", rendering: false }, saveFile)).toEqual({
      kind: "unavailable",
      message: "There is no rendered model to download yet.",
    });
    expect((await runExport(DOWNLOAD_STL, { blockName: "B", rendering: true }, saveFile)).kind).toBe("unavailable");
    expect(
      await runExport(
        DOWNLOAD_STL,
        { blockName: "B", presetName: "New", rendered: { model: triangle, presetName: "Old" }, rendering: true },
        saveFile,
      ),
    ).toMatchObject({ kind: "unavailable", message: expect.stringContaining('another preset than "New"') });
    expect(
      await runExport(
        DOWNLOAD_STL,
        { blockName: "B", parametersKey: '{"size":[1,1,1]}', rendered: { model: triangle }, rendering: false },
        saveFile,
      ),
    ).toMatchObject({ kind: "unavailable", message: expect.stringContaining("customized values") });
    expect(await runExport("other", { blockName: "B", rendering: false }, saveFile)).toEqual({
      kind: "unavailable",
      message: "Unknown action other.",
    });
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("builds safe file names", () => {
    expect(fileBaseName({ blockName: "Brick", presetName: 'a/b:c*"d' })).toBe("Brick - a_b_c_d");
    expect(fileBaseName({ blockName: "///" })).toBe("_");
    expect(fileBaseName({ blockName: " " })).toBe("model");
  });
});

describe("PreviewController", () => {
  it("exports the model of the last completed render", async () => {
    const context = fakeContext();
    const controller = new PreviewController(context);
    controller.blockName = "Brick";
    await controller.runAction(DOWNLOAD_STL);
    expect(controller.getNotice()).toBe("There is no rendered model to download yet.");

    controller.renderStarted(undefined);
    controller.renderCompleted(triangle);
    await controller.runAction(DOWNLOAD_STL);
    expect(context.saveFile).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "Brick.stl" }));
    expect(controller.getNotice()).toBe("Saved /ws/Brick.stl");
  });

  it("keeps the preset selection in the preview state and notifies listeners", async () => {
    const context = fakeContext(undefined);
    const controller = new PreviewController(context);
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    controller.selectPreset("Brick 2x2");
    expect(controller.storedPreset()).toBe("Brick 2x2");
    controller.renderStarted("Brick 1x1");
    controller.renderCompleted(triangle);
    await controller.runAction(DOWNLOAD_3MF);
    expect(controller.getNotice()).toContain('another preset than "Brick 2x2"');
    expect(listener).toHaveBeenCalled();
    controller.renderStarted("Brick 2x2");
    controller.renderFailed();
    unsubscribe();
    controller.setNotice(undefined);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps customizer values in the preview state and downloads only the rendered values", async () => {
    const context = fakeContext();
    const controller = new PreviewController(context);
    controller.selectPreset("P");
    controller.storeCustomizer({ blockFqn: "a.Brick", values: { size: { typeKey: "k", value: 1 } } });
    expect(controller.storedCustomizer()).toEqual({ blockFqn: "a.Brick", values: { size: { typeKey: "k", value: 1 } } });
    expect(controller.storedPreset()).toBe("P");
    controller.presetName = undefined;

    controller.parametersKey = "new";
    controller.renderStarted(undefined, "old");
    controller.renderCompleted(triangle);
    await controller.runAction(DOWNLOAD_STL);
    expect(controller.getNotice()).toContain("customized values");
    controller.renderStarted(undefined, "new");
    controller.renderCompleted(triangle);
    await controller.runAction(DOWNLOAD_STL);
    expect(context.saveFile).toHaveBeenCalledTimes(1);
  });

  it("reports save failures and posts diagnostics to the host", async () => {
    const context = fakeContext();
    vi.mocked(context.saveFile).mockRejectedValueOnce(new Error("disk full"));
    const controller = new PreviewController(context);
    controller.renderStarted(undefined);
    controller.renderCompleted(triangle);
    await controller.runAction(DOWNLOAD_STL);
    expect(controller.getNotice()).toBe("Saving failed: disk full");
    vi.mocked(context.saveFile).mockRejectedValueOnce("plain");
    await controller.runAction(DOWNLOAD_STL);
    expect(controller.getNotice()).toBe("Saving failed: plain");
    controller.reportDiagnostics("openscad-wasm", [{ severity: "warning", message: "w" }]);
    expect(context.posted).toEqual([
      { type: "engineDiagnostics", engineId: "openscad-wasm", diagnostics: [{ severity: "warning", message: "w" }] },
    ]);
  });

  it("chooses a stored preset only when it still exists", () => {
    expect(choosePreset(["a", "b"], "b")).toBe("b");
    expect(choosePreset(["a", "b"], "gone")).toBe("a");
    expect(choosePreset([], undefined)).toBeUndefined();
  });
});

describe("GeometryPreview helpers", () => {
  it("keys engine parameters, with no parameters as the empty key", () => {
    expect(parametersKeyOf(undefined)).toBe("");
    expect(parametersKeyOf({ size: [1, 1, 1] })).toBe('{"size":[1,1,1]}');
  });

  it("recognizes engine errors by shape, since engines bring their own classes", () => {
    const diagnostics = [{ severity: "error" as const, message: "bad", line: 3 }];
    expect(renderFailure(Object.assign(new Error("Render failed"), { diagnostics }))).toEqual({
      message: "Render failed",
      diagnostics,
    });
    expect(renderFailure(new Error("plain"))).toEqual({
      message: "plain",
      diagnostics: [{ severity: "error", message: "plain" }],
    });
    expect(renderFailure("text").diagnostics).toEqual([{ severity: "error", message: "text" }]);
  });
});
