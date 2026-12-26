import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { encodeDefines } from "@machineblocks/render-target/customizer";
import {
  ScadPreview,
  type Diagnostic as ScadDiagnostic,
  type ScadPreviewStatus,
  type ScadRenderer,
} from "@machineblocks/scad-react";
import { mapDiagnosticPaths, type ScadReference } from "@machineblocks/scad-renderer";
import type { PreviewRenderContext } from "../blockmlApi";
import type { CustomizerField } from "../shared/customizer";
import type { PreparedModel, PreparedPresets } from "../shared/protocol";
import { choosePreset, type PreviewController } from "./controller";
import { Customizer } from "./customizer/Customizer";
import {
  applyPreset,
  editedValues,
  keptPresetChoice,
  profileChoice,
  retainValues,
  storedFor,
  typeKey,
  type PresetChoice,
  type StoredValues,
} from "./customizer/values";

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

/** Defines key of the customizer values; empty without values, as exportActions compares it. */
export function definesKeyOf(defines: Readonly<Record<string, unknown>>): string {
  return Object.keys(defines).length > 0 ? JSON.stringify(defines) : "";
}

interface CustomizerState {
  values: StoredValues;
  configProfile?: string;
}

/** Customizer values and their translation by the renderer's binding plan. */
function useCustomizer(prepared: PreparedModel, controller: PreviewController, enabled: boolean) {
  const model = enabled ? prepared.customizer : undefined;
  const plan = prepared.bindingPlan;
  const [state, setState] = useState<CustomizerState>(() => {
    const stored = controller.storedCustomizer();
    return model
      ? {
          values: storedFor(stored, model.blockFqn, model.fields),
          configProfile: stored?.blockFqn === model.blockFqn ? profileChoice(plan?.config, stored.configProfile) : undefined,
        }
      : { values: {} };
  });
  const { values, configProfile } = state;

  const update = (next: CustomizerState) => {
    setState(next);
    if (model) {
      controller.storeCustomizer({ blockFqn: model.blockFqn, ...next });
    }
  };

  useEffect(() => {
    if (model) {
      setState((current) => {
        const kept = {
          values: retainValues(current.values, model.fields),
          configProfile: profileChoice(plan?.config, current.configProfile),
        };
        controller.storeCustomizer({ blockFqn: model.blockFqn, ...kept });
        return kept;
      });
    }
  }, [controller, model, plan]);

  const catalogs = useMemo(() => (model ? (prepared.presetCatalogs ?? []) : []), [model, prepared.presetCatalogs]);
  const [presetChoice, setPresetChoice] = useState<PresetChoice>({});
  useEffect(() => {
    setPresetChoice((current) => keptPresetChoice(catalogs, current));
  }, [catalogs]);

  const encoded = useMemo(() => {
    const edited = editedValues(values);
    return plan && (Object.keys(edited).length > 0 || configProfile !== undefined)
      ? encodeDefines(plan, edited, configProfile !== undefined ? { configProfile } : undefined)
      : { defines: {}, errors: [], ignored: [] };
  }, [plan, values, configProfile]);
  const errors = useMemo(
    () =>
      Object.fromEntries(
        encoded.errors.filter((error) => error.source === "property").map((error) => [error.property, error.message]),
      ),
    [encoded],
  );

  return {
    model,
    plan,
    values,
    errors,
    configProfile,
    configError: encoded.errors.find((error) => error.source === "config")?.message,
    defines: encoded.defines,
    change: (field: CustomizerField, value: unknown) =>
      update({ ...state, values: { ...values, [field.name]: { typeKey: typeKey(field), value } } }),
    reset: (field: CustomizerField) => {
      const { [field.name]: _removed, ...rest } = values;
      update({ ...state, values: rest });
    },
    resetAll: () => update({ ...state, values: {} }),
    selectProfile: (id: string) => update({ ...state, configProfile: profileChoice(plan?.config, id) }),
    catalogs,
    presetChoice,
    selectCatalog: (fqn: string | undefined) => setPresetChoice(fqn ? { catalogFqn: fqn } : {}),
    selectPreset: (id: string | undefined) => {
      const preset = catalogs
        .find((catalog) => catalog.fqn === presetChoice.catalogFqn)
        ?.presets.find((candidate) => candidate.id === id);
      if (!preset || !model) {
        setPresetChoice({ catalogFqn: presetChoice.catalogFqn });
        return;
      }
      const applied = applyPreset(values, model.fields, preset);
      update({ ...state, values: applied.values });
      setPresetChoice({ catalogFqn: presetChoice.catalogFqn, presetId: preset.id, skipped: applied.skipped });
    },
  };
}

export function PreviewApp({ kind, prepared, controller, context, renderer }: PreviewAppProps) {
  const presets = kind === "presets" ? (prepared as PreparedPresets) : undefined;
  const customizer = useCustomizer(prepared, controller, kind === "model");
  const definesKey = definesKeyOf(customizer.defines);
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
  controller.definesKey = definesKey;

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
      <div className={customizer.model ? "mb-body mb-body-customizer" : "mb-body"}>
        <div className="mb-view">
          <ScadPreview
            renderer={renderer}
            mainPath={prepared.mainPath}
            source={prepared.source}
            files={prepared.files}
            presetFile={presets?.presetFile}
            presetName={presetName}
            defines={customizer.defines}
            onRenderStart={(request) => controller.renderStarted(request.presetName, definesKeyOf(request.defines ?? {}))}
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
        {customizer.model && (
          <Customizer
            model={customizer.model}
            plan={customizer.plan}
            values={customizer.values}
            errors={customizer.errors}
            configProfile={customizer.configProfile}
            configError={customizer.configError}
            onSelectProfile={customizer.selectProfile}
            catalogs={customizer.catalogs}
            presetChoice={customizer.presetChoice}
            onSelectCatalog={customizer.selectCatalog}
            onSelectPreset={customizer.selectPreset}
            onChange={customizer.change}
            onReset={customizer.reset}
            onResetAll={customizer.resetAll}
          />
        )}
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
