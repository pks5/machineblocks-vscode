import { describe, expect, it, vi } from "vitest";
import {
  ENGINE_REGISTRY_GLOBAL,
  type GeometryEngineRegistry,
  type GeometryEngineView,
  type RenderGeometryRequest,
  type RenderGeometryResult,
} from "@machineblocks/geometry-engine";
import { EngineLoader } from "../src/webview/engineLoader";
import { RenderScheduler } from "../src/webview/renderScheduler";

const engine = {
  id: "openscad-wasm",
  displayName: "OpenSCAD WASM",
  version: "3.0.1",
  script: "https://webview/engine/dist/webview.js",
  baseUrl: "https://webview/engine/",
};

function view(): GeometryEngineView {
  return { render: vi.fn(), encodeParameters: vi.fn(), dispose: vi.fn() };
}

describe("EngineLoader", () => {
  it("loads each engine script once and creates views with the package base URL", async () => {
    const target: Record<string, unknown> = {};
    const factory = vi.fn(() => view());
    const loadScript = vi.fn(async () => {
      (target[ENGINE_REGISTRY_GLOBAL] as GeometryEngineRegistry).register("openscad-wasm", factory);
    });
    const loader = new EngineLoader(target, loadScript);
    await loader.createView(engine);
    await loader.createView(engine);
    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(factory).toHaveBeenCalledWith({ baseUrl: "https://webview/engine/" });
  });

  it("fails when the script does not register the engine and retries later", async () => {
    const loadScript = vi.fn(async () => undefined);
    const loader = new EngineLoader({}, loadScript);
    await expect(loader.createView(engine)).rejects.toThrow(
      "OpenSCAD WASM 3.0.1 did not register the geometry engine openscad-wasm.",
    );
    await expect(loader.createView(engine)).rejects.toThrow("did not register");
    expect(loadScript).toHaveBeenCalledTimes(2);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const result = (name: string): RenderGeometryResult => ({
  model: { positions: new Float32Array(), name } as never,
  diagnostics: [],
  elapsedMs: 1,
});

describe("RenderScheduler", () => {
  it("runs one render at a time and only the newest pending request next", async () => {
    const renders: Array<{ request: RenderGeometryRequest; done: ReturnType<typeof deferred<RenderGeometryResult>> }> = [];
    const engineView = view();
    vi.mocked(engineView.render).mockImplementation((request) => {
      const done = deferred<RenderGeometryResult>();
      renders.push({ request, done });
      return done.promise;
    });
    const handlers = { onStart: vi.fn(), onResult: vi.fn(), onError: vi.fn() };
    const scheduler = new RenderScheduler(engineView, handlers);
    scheduler.submit({ payload: 1 });
    scheduler.submit({ payload: 2 });
    scheduler.submit({ payload: 3 });
    expect(renders.map((render) => render.request.payload)).toEqual([1]);
    renders[0]!.done.resolve(result("1"));
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    expect(renders[1]!.request.payload).toBe(3);
    renders[1]!.done.resolve(result("3"));
    await vi.waitFor(() => expect(handlers.onResult).toHaveBeenCalledTimes(2));
    expect(handlers.onStart.mock.calls.map(([request]) => request.payload)).toEqual([1, 3]);
  });

  it("drops errors superseded by a pending request, aborts, and stays silent after dispose", async () => {
    const first = deferred<RenderGeometryResult>();
    const second = deferred<RenderGeometryResult>();
    const engineView = view();
    const signals: AbortSignal[] = [];
    vi.mocked(engineView.render)
      .mockImplementationOnce((_request, options) => {
        signals.push(options!.signal!);
        return first.promise;
      })
      .mockImplementationOnce(() => second.promise);
    const handlers = { onStart: vi.fn(), onResult: vi.fn(), onError: vi.fn() };
    const scheduler = new RenderScheduler(engineView, handlers);
    scheduler.submit({ payload: 1 });
    scheduler.submit({ payload: 2 });
    first.reject(new Error("superseded"));
    await vi.waitFor(() => expect(engineView.render).toHaveBeenCalledTimes(2));
    expect(handlers.onError).not.toHaveBeenCalled();
    scheduler.dispose();
    second.resolve(result("2"));
    await Promise.resolve();
    expect(handlers.onResult).not.toHaveBeenCalled();

    const failing = view();
    vi.mocked(failing.render).mockRejectedValue(new Error("bad"));
    const failed = { onStart: vi.fn(), onResult: vi.fn(), onError: vi.fn() };
    new RenderScheduler(failing, failed).submit({ payload: 1 });
    await vi.waitFor(() => expect(failed.onError).toHaveBeenCalledWith(new Error("bad")));
  });
});
