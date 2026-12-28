import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompileService } from "../src/compile/compileService";
import { CompileOnSave, isRenderable } from "../src/compileOnSave";
import { PreviewTracker } from "../src/preview/previewTracker";
import { Uri, createTextDocument, mock } from "./mocks/vscode";
import { BLOCKS, ENGINE, ROOT, blockInfo, fakeApi, fakeCompiler, flush } from "./helpers";

const BRICK = `${BLOCKS}/Brick.bml`;
const STEP = `${BLOCKS}/Step.bml`;
const PRESETS = `${BLOCKS}/BrickPresets.bml`;
const CONFIG = `${BLOCKS}/DefaultConfigSet.bml`;
const CONFIG_FQN = "com.acme.examples.DefaultConfigSet";

function setup(info = blockInfo()) {
  const api = fakeApi(() => info);
  const compiler = fakeCompiler();
  const service = new CompileService(compiler);
  const tracker = new PreviewTracker();
  const onSave = new CompileOnSave(api, service, tracker, async () => ROOT);
  return { api, compiler, service, tracker, onSave };
}

describe("isRenderable", () => {
  it("accepts Blocks and Sets by their base type chain", () => {
    expect(isRenderable(blockInfo())).toBe(true);
    expect(isRenderable(blockInfo({ baseTypeChain: ["com.machineblocks.bml.core.Set"] }))).toBe(true);
    expect(
      isRenderable(
        blockInfo({
          fqn: CONFIG_FQN,
          baseTypeChain: [
            "com.machineblocks.bml.core.ConfigSet",
            "com.machineblocks.bml.core.Block",
            "org.blockml.bml.core.Block",
          ],
        }),
      ),
    ).toBe(true);
    expect(isRenderable(blockInfo({ baseTypeChain: ["org.blockml.bml.core.Block"] }))).toBe(false);
    expect(isRenderable(blockInfo({ status: "parseError" }))).toBe(false);
    expect(isRenderable(undefined)).toBe(false);
  });
});

describe("CompileOnSave", () => {
  beforeEach(() => mock.reset());

  it("compiles a saved renderable file and refreshes its preview", async () => {
    const { api, compiler } = setup();
    mock.save(createTextDocument(Uri.file(BRICK)));
    await flush();
    expect(compiler.calls).toEqual([{ rootDir: ROOT, file: BRICK, engine: ENGINE, write: false }]);
    expect(api.refreshPreviews).toHaveBeenCalledWith(Uri.file(BRICK));
  });

  it("ignores other languages, non-file schemes, and non-renderable Blocks", async () => {
    const { compiler, onSave } = setup(blockInfo({ baseTypeChain: ["org.blockml.bml.core.Block"] }));
    await onSave.onSave(createTextDocument(Uri.file(`${BLOCKS}/notes.md`), "markdown") as never);
    await onSave.onSave(createTextDocument(Uri.parse("untitled:Untitled-1")) as never);
    await onSave.onSave(createTextDocument(Uri.file(BRICK)) as never);
    expect(compiler.calls).toEqual([]);
  });

  it("does nothing when the setting is off or no project root exists", async () => {
    const { compiler, onSave, api, service, tracker } = setup();
    mock.setConfiguration("machineblocks.compileOnSave", false);
    await onSave.onSave(createTextDocument(Uri.file(BRICK)) as never);
    mock.setConfiguration("machineblocks.compileOnSave", true);
    const outside = new CompileOnSave(api, service, tracker, async () => undefined);
    await outside.onSave(createTextDocument(Uri.file(BRICK)) as never);
    expect(compiler.calls).toEqual([]);
    outside.dispose();
    onSave.dispose();
  });

  it("recompiles and refreshes the other previews the add-on serves", async () => {
    const { api, compiler, tracker, onSave } = setup();
    const step = { rootDir: ROOT, file: STEP, owner: STEP };
    const brickJob = { rootDir: ROOT, file: BRICK, owner: BRICK };
    tracker.track(Uri.file(STEP) as never, "machineblocks.model", [step]);
    tracker.track(Uri.file(PRESETS) as never, "machineblocks.presets", [
      { rootDir: ROOT, file: PRESETS, owner: PRESETS },
      { rootDir: ROOT, selector: "com.acme.examples.Brick", owner: PRESETS },
      brickJob,
    ]);
    tracker.track(Uri.file(BRICK) as never, "machineblocks.model", [brickJob]);
    // Previews that still exist call prepare again during the refresh.
    vi.mocked(api.refreshPreviews).mockImplementation(async (uri) => {
      if (uri?.fsPath !== STEP) {
        for (const tracked of tracker.all()) {
          if (tracked.uri.toString() === uri?.toString()) {
            tracker.track(tracked.uri, tracked.rendererId, tracked.jobs);
          }
        }
      }
    });

    await onSave.onSave(createTextDocument(Uri.file(BRICK)) as never);

    expect(compiler.calls.map((call) => call.file ?? call.selector)).toEqual([
      BRICK,
      STEP,
      PRESETS,
      "com.acme.examples.Brick",
    ]);
    expect(vi.mocked(api.refreshPreviews).mock.calls.map(([uri]) => uri?.fsPath)).toEqual([BRICK, STEP, PRESETS]);
    // The Step preview did not reach prepare during its refresh: it was closed.
    expect(tracker.all().map((tracked) => tracked.uri.fsPath)).toEqual([PRESETS, BRICK]);
  });

  it("compiles a saved ConfigSet and refreshes previews that imported it", async () => {
    const { api, compiler, tracker, onSave } = setup(
      blockInfo({
        uri: `file://${CONFIG}`,
        fqn: CONFIG_FQN,
        baseTypeChain: [
          "com.machineblocks.bml.core.ConfigSet",
          "com.machineblocks.bml.core.Block",
          "org.blockml.bml.core.Block",
        ],
      }),
    );
    const brickJob = { rootDir: ROOT, file: BRICK, owner: BRICK };
    tracker.track(Uri.file(BRICK) as never, "machineblocks.model", [
      brickJob,
      { rootDir: ROOT, selector: CONFIG_FQN, owner: BRICK },
    ]);
    vi.mocked(api.refreshPreviews).mockImplementation(async (uri) => {
      for (const tracked of tracker.all()) {
        if (tracked.uri.toString() === uri?.toString()) {
          tracker.track(tracked.uri, tracked.rendererId, tracked.jobs);
        }
      }
    });

    await onSave.onSave(createTextDocument(Uri.file(CONFIG)) as never);

    expect(compiler.calls.map((call) => call.file ?? call.selector)).toEqual([CONFIG, BRICK, CONFIG_FQN]);
    expect(vi.mocked(api.refreshPreviews).mock.calls.map(([uri]) => uri?.fsPath)).toEqual([CONFIG, BRICK]);
    expect(tracker.all().map((tracked) => tracked.uri.fsPath)).toEqual([BRICK]);
  });
});
