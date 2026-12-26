import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  EngineMessage,
  GeometryEngineView,
  MeshModel,
  RenderGeometryRequest,
  RenderGeometryResult,
} from "@machineblocks/geometry-engine";
import { ModelViewer } from "@machineblocks/geometry-engine/viewer";
import { RenderScheduler } from "./renderScheduler";

export type PreviewStatus = "idle" | "rendering" | "success" | "error";

export interface RenderFailure {
  message: string;
  diagnostics: EngineMessage[];
}

/** The engine's error class lives in the engine's bundle, so it is recognized by shape. */
export function renderFailure(error: unknown): RenderFailure {
  const message = error instanceof Error ? error.message : String(error);
  const diagnostics = (error as { diagnostics?: unknown } | null)?.diagnostics;
  return {
    message,
    diagnostics: Array.isArray(diagnostics) && diagnostics.length > 0 ? (diagnostics as EngineMessage[]) : [{ severity: "error", message }],
  };
}

/** Key of the parameters a render uses; empty without parameters, as exportActions compares it. */
export function parametersKeyOf(parameters: unknown): string {
  return parameters === undefined ? "" : JSON.stringify(parameters);
}

export interface GeometryPreviewProps {
  view: GeometryEngineView;
  payload: unknown;
  presetName?: string;
  parameters?: unknown;
  /** Delay between the last parameter change and the start of a render. */
  debounceMs?: number;
  children?: ReactNode;
  onRenderStart?(request: RenderGeometryRequest): void;
  onRenderComplete?(result: RenderGeometryResult): void;
  onError?(failure: RenderFailure): void;
  onStatusChange?(status: PreviewStatus): void;
}

/** Renders the payload with the engine view whenever it or the parameters change. */
export function GeometryPreview(props: GeometryPreviewProps) {
  const { view, payload, presetName, parameters, debounceMs = 300, children } = props;
  const [model, setModel] = useState<MeshModel | null>(null);
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const latest = useRef(props);
  latest.current = props;
  const scheduler = useRef<RenderScheduler | null>(null);
  const submittedPayload = useRef<unknown>(undefined);

  useEffect(() => {
    const created = new RenderScheduler(view, {
      onStart(request) {
        setStatus("rendering");
        latest.current.onRenderStart?.(request);
      },
      onResult(result) {
        setModel(result.model);
        setStatus("success");
        latest.current.onRenderComplete?.(result);
      },
      onError(error) {
        setStatus("error");
        latest.current.onError?.(renderFailure(error));
      },
    });
    scheduler.current = created;
    submittedPayload.current = undefined;
    return () => {
      created.dispose();
      scheduler.current = null;
    };
  }, [view]);

  const key = `${presetName ?? ""}\u0000${parametersKeyOf(parameters)}`;
  useEffect(() => {
    const current = scheduler.current;
    if (!current) return;
    const request: RenderGeometryRequest = { payload };
    if (presetName !== undefined) request.presetName = presetName;
    if (parameters !== undefined) request.parameters = parameters;
    // A new payload renders at once; parameter edits wait until typing pauses.
    const delay = submittedPayload.current === payload ? debounceMs : 0;
    const timer = setTimeout(() => {
      submittedPayload.current = payload;
      current.submit(request);
    }, delay);
    return () => clearTimeout(timer);
  }, [view, payload, key]);

  useEffect(() => {
    latest.current.onStatusChange?.(status);
  }, [status]);

  return <ModelViewer model={model}>{children}</ModelViewer>;
}
