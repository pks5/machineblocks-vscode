import { createRoot, type Root } from "react-dom/client";
import { createOpenScadWasmRenderer } from "@machineblocks/scad-renderer-wasm";
import type { ScadRenderer } from "@machineblocks/scad-renderer";
import type { PreviewRenderContext, PreviewRenderer } from "../blockmlApi";
import {
  MODEL_RENDERER_ID,
  PRESETS_RENDERER_ID,
  type PreparedModel,
} from "../shared/protocol";
import { PreviewController, receivedFiles } from "./controller";
import { PreviewApp } from "./PreviewApp";
import "./preview.css";

// document.currentScript is only set while this script runs for the first time.
const scriptUrl = (document.currentScript as HTMLScriptElement | null)?.src ?? document.baseURI;

let sharedRenderer: ScadRenderer | undefined;

/** One OpenSCAD renderer per page, loading the runtime shipped next to this script. */
function pageRenderer(): ScadRenderer {
  sharedRenderer ??= createOpenScadWasmRenderer({
    scriptUrl: new URL("openscad/openscad.js", scriptUrl).href,
    wasmUrl: new URL("openscad/openscad.wasm", scriptUrl).href,
  });
  return sharedRenderer;
}

function createRenderer(kind: "model" | "presets"): PreviewRenderer<HTMLElement> {
  let root: Root | undefined;
  let controller: PreviewController | undefined;
  let context: PreviewRenderContext | undefined;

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
      root.render(
        <PreviewApp
          kind={kind}
          prepared={{ ...prepared, files: receivedFiles(prepared.files) }}
          controller={controller}
          context={context!}
          renderer={pageRenderer()}
        />,
      );
    },
    dispose() {
      controller?.post({ type: "detach" });
      root?.unmount();
      sharedRenderer?.dispose();
      sharedRenderer = undefined;
    },
  };
}

interface BlockmlPreviewGlobal {
  preview: { registerRenderer(id: string, renderer: PreviewRenderer<HTMLElement>): void };
}

const blockml = (window as unknown as { blockml: BlockmlPreviewGlobal }).blockml;
blockml.preview.registerRenderer(MODEL_RENDERER_ID, createRenderer("model"));
blockml.preview.registerRenderer(PRESETS_RENDERER_ID, createRenderer("presets"));
