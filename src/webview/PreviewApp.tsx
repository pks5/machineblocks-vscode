import { useEffect, useState, useSyncExternalStore } from "react";
import {
  ScadPreview,
  type Diagnostic as ScadDiagnostic,
  type ScadPreviewStatus,
  type ScadRenderer,
} from "@machineblocks/scad-react";
import { mapDiagnosticPaths, type ScadReference } from "@machineblocks/scad-renderer";
import type { PreviewRenderContext } from "../blockmlApi";
import type { PreparedModel, PreparedPresets } from "../shared/protocol";
import { choosePreset, type PreviewController } from "./controller";

export interface PreviewAppProps {
  kind: "model" | "presets";
  prepared: PreparedModel | PreparedPresets;
  controller: PreviewController;
  context: PreviewRenderContext;
  renderer: ScadRenderer;
}

function baseName(file: string): string {
  return file.slice(file.replace(/\\/g, "/").lastIndexOf("/") + 1);
}

function statusText(status: ScadPreviewStatus, elapsedMs: number | undefined): string {
  switch (status) {
    case "rendering":
      return "Rendering…";
    case "error":
      return "Render failed";
    case "success":
      return elapsedMs !== undefined ? `Rendered in ${Math.round(elapsedMs)} ms` : "Rendered";
    default:
      return "";
  }
}

export function PreviewApp({ kind, prepared, controller, context, renderer }: PreviewAppProps) {
  const presets = kind === "presets" ? (prepared as PreparedPresets) : undefined;
  const [selected, setSelected] = useState(() =>
    presets ? choosePreset(presets.parameterSets, controller.storedPreset()) : undefined,
  );
  const presetName = presets ? choosePreset(presets.parameterSets, selected) : undefined;
  const [status, setStatus] = useState<ScadPreviewStatus>("idle");
  const [elapsedMs, setElapsedMs] = useState<number>();
  const [problems, setProblems] = useState<ScadDiagnostic[]>([]);
  const notice = useSyncExternalStore(controller.subscribe, controller.getNotice);

  controller.blockName = prepared.blockName;
  controller.presetName = presetName;

  useEffect(() => {
    if (presetName !== undefined && presetName !== controller.storedPreset()) {
      controller.selectPreset(presetName);
    }
  }, [controller, presetName]);

  const reveal = (file: string | undefined, line: number | undefined) =>
    context.revealSource(file ? { file, line: line ?? 1, column: 1 } : undefined);

  const report = (diagnostics: ScadDiagnostic[]) => {
    const mapped = mapDiagnosticPaths(diagnostics, prepared);
    setProblems(mapped);
    controller.reportDiagnostics(mapped);
  };

  const skipped: ScadReference[] = prepared.unresolved;

  return (
    <div className="mb-preview">
      {presets && (
        <div className="mb-toolbar">
          <label>
            Preset{" "}
            <select value={presetName} onChange={(event) => setSelected(event.target.value)}>
              {presets.parameterSets.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <span className="mb-target">{presets.targetFqn}</span>
        </div>
      )}
      <div className="mb-view">
        <ScadPreview
          renderer={renderer}
          mainPath={prepared.mainPath}
          source={prepared.source}
          files={prepared.files}
          presetFile={presets?.presetFile}
          presetName={presetName}
          onRenderStart={(request) => controller.renderStarted(request.presetName)}
          onRenderComplete={(result) => {
            controller.renderCompleted(result.model);
            setElapsedMs(result.elapsedMs);
            report(result.diagnostics);
          }}
          onError={(error) => {
            controller.renderFailed();
            report(error.diagnostics);
          }}
          onStatusChange={setStatus}
        >
          <div className={`mb-status mb-status-${status}`}>{statusText(status, elapsedMs)}</div>
        </ScadPreview>
      </div>
      {notice && (
        <div className="mb-notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => controller.setNotice(undefined)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {(problems.length > 0 || skipped.length > 0) && (
        <ul className="mb-problems">
          {problems.map((problem, index) => (
            <li key={`p${index}`} className={`mb-${problem.severity}`}>
              <span className="mb-severity">{problem.severity}</span> {problem.message}
              {problem.file && (
                <button type="button" className="mb-link" onClick={() => reveal(problem.file, problem.line)}>
                  {baseName(problem.file)}
                  {problem.line ? `:${problem.line}` : ""}
                </button>
              )}
            </li>
          ))}
          {skipped.map((reference, index) => (
            <li key={`u${index}`} className="mb-warning">
              <span className="mb-severity">warning</span> Not followed: {reference.reference}
              <button type="button" className="mb-link" onClick={() => reveal(reference.from, reference.line)}>
                {baseName(reference.from)}:{reference.line}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
