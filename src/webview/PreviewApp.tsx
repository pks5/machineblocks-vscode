import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { EncodedParameters, EngineMessage, GeometryEngineView } from "@machineblocks/geometry-engine";
import type { PreviewRenderContext } from "../blockmlApi";
import type { CustomizerField } from "../shared/customizer";
import type { PreparedModel, PreparedPresets } from "../shared/protocol";
import { choosePreset, type PreviewController } from "./controller";
import { DownloadMenu } from "./DownloadMenu";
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
import { GeometryPreview, parametersKeyOf, type PreviewStatus } from "./GeometryPreview";

export interface PreviewAppProps {
  kind: "model" | "presets";
  prepared: PreparedModel | PreparedPresets;
  controller: PreviewController;
  context: PreviewRenderContext;
  view: GeometryEngineView;
}

function baseName(file: string): string {
  return file.slice(file.replace(/\\/g, "/").lastIndexOf("/") + 1);
}

function statusText(status: PreviewStatus, elapsedMs: number | undefined): string {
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

interface CustomizerState {
  values: StoredValues;
  configProfile?: string;
}

const NOTHING_ENCODED: EncodedParameters = { parameters: undefined, errors: [] };

/** Customizer values and their translation by the geometry engine. */
function useCustomizer(prepared: PreparedModel, view: GeometryEngineView, controller: PreviewController, enabled: boolean) {
  const model = enabled ? prepared.customizer : undefined;
  const plan = prepared.customization;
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
    return Object.keys(edited).length > 0 || configProfile !== undefined
      ? view.encodeParameters(prepared.payload, edited, configProfile !== undefined ? { configProfile } : {})
      : NOTHING_ENCODED;
  }, [view, prepared.payload, values, configProfile]);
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
    parameters: encoded.parameters,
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

export function PreviewApp({ kind, prepared, controller, context, view }: PreviewAppProps) {
  const presets = kind === "presets" ? (prepared as PreparedPresets) : undefined;
  const customizer = useCustomizer(prepared, view, controller, kind === "model");
  const parametersKey = parametersKeyOf(customizer.parameters);
  const [selected, setSelected] = useState(() =>
    presets ? choosePreset(presets.parameterSets, controller.storedPreset()) : undefined,
  );
  const presetName = presets ? choosePreset(presets.parameterSets, selected) : undefined;
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const [elapsedMs, setElapsedMs] = useState<number>();
  const [problems, setProblems] = useState<EngineMessage[]>([]);
  const notice = useSyncExternalStore(controller.subscribe, controller.getNotice);

  controller.blockName = prepared.blockName;
  controller.presetName = presetName;
  controller.parametersKey = parametersKey;

  useEffect(() => {
    if (presetName !== undefined && presetName !== controller.storedPreset()) {
      controller.selectPreset(presetName);
    }
  }, [controller, presetName]);

  const reveal = (file: string | undefined, line: number | undefined) =>
    context.revealSource(file ? { file, line: line ?? 1, column: 1 } : undefined);

  const report = (diagnostics: EngineMessage[]) => {
    setProblems(diagnostics);
    controller.reportDiagnostics(prepared.engine.id, diagnostics);
  };

  const shown = [...problems, ...prepared.warnings];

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
          <GeometryPreview
            view={view}
            payload={prepared.payload}
            presetName={presetName}
            parameters={customizer.parameters}
            onRenderStart={(request) => controller.renderStarted(request.presetName, parametersKeyOf(request.parameters))}
            onRenderComplete={(result) => {
              controller.renderCompleted(result.model);
              setElapsedMs(result.elapsedMs);
              report(result.diagnostics);
            }}
            onError={(failure) => {
              controller.renderFailed();
              report(failure.diagnostics);
            }}
            onStatusChange={setStatus}
          >
            <DownloadMenu onDownload={(actionId) => void controller.runAction(actionId)} />
            <div className={`mb-status mb-status-${status}`}>{statusText(status, elapsedMs)}</div>
          </GeometryPreview>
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
      {shown.length > 0 && (
        <ul className="mb-problems">
          {shown.map((problem, index) => (
            <li key={index} className={`mb-${problem.severity}`}>
              <span className="mb-severity">{problem.severity}</span> {problem.message}
              {problem.file && (
                <button type="button" className="mb-link" onClick={() => reveal(problem.file, problem.line)}>
                  {baseName(problem.file)}
                  {problem.line ? `:${problem.line}` : ""}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
