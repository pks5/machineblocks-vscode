import {
  isAbortError,
  type GeometryEngineView,
  type RenderGeometryRequest,
  type RenderGeometryResult,
} from "@machineblocks/geometry-engine";

export interface RenderSchedulerHandlers {
  onStart(request: RenderGeometryRequest): void;
  onResult(result: RenderGeometryResult): void;
  onError(error: unknown): void;
}

/**
 * Runs at most one render at a time and coalesces requests submitted meanwhile, so that only
 * the newest one runs next. Results and errors are delivered in request order only: nothing
 * older than what was already delivered is ever reported.
 */
export class RenderScheduler {
  private sequence = 0;
  private delivered = 0;
  private running: AbortController | null = null;
  private pending: { sequence: number; request: RenderGeometryRequest } | null = null;
  private disposed = false;

  constructor(
    private readonly view: GeometryEngineView,
    private readonly handlers: RenderSchedulerHandlers,
  ) {}

  submit(request: RenderGeometryRequest): void {
    const sequence = ++this.sequence;
    if (this.running) {
      this.pending = { sequence, request };
    } else {
      this.start(sequence, request);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pending = null;
    this.running?.abort();
  }

  private start(sequence: number, request: RenderGeometryRequest): void {
    const controller = new AbortController();
    this.running = controller;
    this.handlers.onStart(request);
    this.view
      .render(request, { signal: controller.signal })
      .then(
        (result) => {
          if (this.disposed || sequence <= this.delivered) return;
          this.delivered = sequence;
          this.handlers.onResult(result);
        },
        (error: unknown) => {
          if (this.disposed || isAbortError(error) || this.pending || sequence <= this.delivered) return;
          this.delivered = sequence;
          this.handlers.onError(error);
        },
      )
      .finally(() => {
        if (this.running !== controller) return;
        this.running = null;
        const next = this.pending;
        this.pending = null;
        if (next && !this.disposed) this.start(next.sequence, next.request);
      });
  }
}
