import { createRoot, type Root } from "react-dom/client";
import type { GeometryEngineView } from "@machineblocks/geometry-engine";
import type { PreviewRenderContext, PreviewRenderer } from "../blockmlApi";
import { MODEL_RENDERER_ID, PRESETS_RENDERER_ID, type PreparedModel } from "../shared/protocol";
import { PreviewController } from "./controller";
import { EngineLoader } from "./engineLoader";
import { PreviewApp } from "./PreviewApp";
import "./preview.css";

const engines = new EngineLoader();

function createRenderer(kind: "model" | "presets"): PreviewRenderer<HTMLElement> {
  let root: Root | undefined;
  let controller: PreviewController | undefined;
  let context: PreviewRenderContext | undefined;
  let view: { script: string; created: Promise<GeometryEngineView> } | undefined;
  let renders = 0;

  /** One engine view per preview page; a payload of another engine script replaces it. */
  function viewFor(prepared: PreparedModel): Promise<GeometryEngineView> {
    if (view?.script !== prepared.engine.script) {
      const previous = view;
      view = { script: prepared.engine.script, created: engines.createView(prepared.engine) };
      void previous?.created.then((old) => old.dispose(), () => undefined);
    }
    return view.created;
  }

  return {
    render(container, data, renderContext) {
      if (!controller) {
        context = renderContext;
        controller = new PreviewController(renderContext);
        const owner = controller;
        renderContext.onAction((actionId) => void owner.runAction(actionId));
        controller.post({ type: "attach" });
      }
      const prepared = data.prepared as PreparedModel | undefined;
      if (!prepared) {
        return;
      }
      root ??= createRoot(container);
      const render = ++renders;
      const target = root;
      viewFor(prepared).then(
        (engineView) => {
          if (render === renders) {
            target.render(
              <PreviewApp kind={kind} prepared={prepared} controller={controller!} context={context!} view={engineView} />,
            );
          }
        },
        (error: unknown) => {
          if (view?.script === prepared.engine.script) {
            view = undefined;
          }
          if (render === renders) {
            target.render(
              <div className="mb-engine-error" role="alert">
                {prepared.engine.displayName}: {error instanceof Error ? error.message : String(error)}
              </div>,
            );
          }
        },
      );
    },
    dispose() {
      controller?.post({ type: "detach" });
      root?.unmount();
      void view?.created.then((engineView) => engineView.dispose(), () => undefined);
      view = undefined;
    },
  };
}

interface BlockmlPreviewGlobal {
  preview: { registerRenderer(id: string, renderer: PreviewRenderer<HTMLElement>): void };
}

const blockml = (window as unknown as { blockml: BlockmlPreviewGlobal }).blockml;
blockml.preview.registerRenderer(MODEL_RENDERER_ID, createRenderer("model"));
blockml.preview.registerRenderer(PRESETS_RENDERER_ID, createRenderer("presets"));
