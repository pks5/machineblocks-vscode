import { useEffect, useMemo, useState } from "react";
import type { CustomizationConfig, CustomizationPlan } from "@machineblocks/geometry-engine";
import type { CustomizerField, CustomizerModel, PresetCatalog } from "../../shared/customizer";
import { accepts, alternativeIndex, defaultValue, editorFor, type Editor } from "./editors";
import { fieldEffect, isEditable, type PresetChoice, type StoredValues } from "./values";

export interface CustomizerProps {
  model: CustomizerModel;
  plan: CustomizationPlan | undefined;
  values: StoredValues;
  /** Geometry engine errors by property name. */
  errors: Readonly<Record<string, string>>;
  /** Chosen config profile; the plan's default when undefined. */
  configProfile?: string;
  configError?: string;
  onSelectProfile(id: string): void;
  /** Preset catalogs of the Block; read-only. */
  catalogs: readonly PresetCatalog[];
  presetChoice: PresetChoice;
  onSelectCatalog(fqn: string | undefined): void;
  onSelectPreset(id: string | undefined): void;
  onChange(field: CustomizerField, value: unknown): void;
  onReset(field: CustomizerField): void;
  onResetAll(): void;
}

interface ValueEditorProps {
  editor: Editor;
  value: unknown;
  disabled: boolean;
  label: string;
  min?: number;
  max?: number;
  onChange(value: unknown): void;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function NumberInput({ value, integer, disabled, label, min, max, onChange }: {
  value: unknown;
  integer: boolean;
  disabled: boolean;
  label: string;
  min?: number;
  max?: number;
  onChange(value: number): void;
}) {
  const text = typeof value === "number" ? String(value) : "";
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  const parsed = draft.trim() === "" ? NaN : Number(draft);
  const invalid = !Number.isFinite(parsed) || (integer && !Number.isInteger(parsed));
  return (
    <input
      type="number"
      aria-label={label}
      className={invalid && draft !== text ? "mb-invalid" : undefined}
      value={draft}
      step={integer ? 1 : "any"}
      min={min}
      max={max}
      disabled={disabled}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = Number(event.target.value);
        if (event.target.value.trim() !== "" && Number.isFinite(next) && (!integer || Number.isInteger(next))) {
          onChange(next);
        }
      }}
    />
  );
}

function JsonInput({ value, disabled, label, onChange }: {
  value: unknown;
  disabled: boolean;
  label: string;
  onChange(value: unknown): void;
}) {
  const text = value === undefined ? "" : JSON.stringify(value);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string>();
  useEffect(() => {
    setDraft(text);
    setError(undefined);
  }, [text]);
  return (
    <span className="mb-json">
      <textarea
        aria-label={label}
        rows={Math.min(6, Math.max(1, Math.ceil(draft.length / 40)))}
        value={draft}
        disabled={disabled}
        onChange={(event) => {
          setDraft(event.target.value);
          try {
            onChange(JSON.parse(event.target.value));
            setError(undefined);
          } catch {
            setError("Not valid JSON.");
          }
        }}
      />
      {error && <span className="mb-field-error">{error}</span>}
    </span>
  );
}

function ValueEditor({ editor, value, disabled, label, min, max, onChange }: ValueEditorProps) {
  switch (editor.kind) {
    case "boolean":
      return (
        <input
          type="checkbox"
          aria-label={label}
          checked={value === true}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      );
    case "number":
      return (
        <NumberInput
          value={value}
          integer={editor.integer}
          disabled={disabled}
          label={label}
          min={min}
          max={max}
          onChange={onChange}
        />
      );
    case "text":
      return (
        <input
          type="text"
          aria-label={label}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "color": {
      const text = typeof value === "string" ? value : "";
      return (
        <span className="mb-color">
          <input
            type="color"
            aria-label={`${label} picker`}
            value={HEX_COLOR.test(text) ? text : "#000000"}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value.toUpperCase())}
          />
          <input
            type="text"
            aria-label={label}
            value={text}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </span>
      );
    }
    case "enum":
      return (
        <select
          aria-label={label}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {!accepts(editor, value) && <option value="">{value === undefined ? "" : String(value)}</option>}
          {editor.options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      );
    case "constant":
      return <span className="mb-constant">{editor.label}</span>;
    case "struct": {
      const object = typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
      return (
        <span className="mb-struct">
          {editor.fields.map((field) => (
            <label key={field.name} className="mb-struct-field" title={field.documentation}>
              <span className="mb-struct-name">{field.name}</span>
              <ValueEditor
                editor={field.editor}
                value={object[field.name]}
                disabled={disabled}
                label={`${label}.${field.name}`}
                onChange={(next) =>
                  onChange({ ...(defaultValue(editor) as Record<string, unknown>), ...object, [field.name]: next })
                }
              />
            </label>
          ))}
        </span>
      );
    }
    case "union": {
      const index = alternativeIndex(editor, value);
      const chosen = editor.alternatives[index]!;
      return (
        <span className="mb-union">
          <select
            aria-label={`${label} kind`}
            value={index}
            disabled={disabled}
            onChange={(event) => {
              const next = editor.alternatives[Number(event.target.value)]!;
              onChange(accepts(next.editor, value) ? value : defaultValue(next.editor));
            }}
          >
            {editor.alternatives.map((alternative, position) => (
              <option key={position} value={position}>
                {alternative.label}
              </option>
            ))}
          </select>
          {chosen.editor.kind !== "constant" && (
            <ValueEditor
              editor={chosen.editor}
              value={accepts(chosen.editor, value) ? value : undefined}
              disabled={disabled}
              label={label}
              min={min}
              max={max}
              onChange={onChange}
            />
          )}
        </span>
      );
    }
    case "json":
      return <JsonInput value={value} disabled={disabled} label={label} onChange={onChange} />;
  }
}

function FieldRow({ field, editor, plan, stored, error, onChange, onReset }: {
  field: CustomizerField;
  editor: Editor;
  plan: CustomizationPlan | undefined;
  stored: { value: unknown } | undefined;
  error: string | undefined;
  onChange(value: unknown): void;
  onReset(): void;
}) {
  const effect = fieldEffect(plan, field.name);
  const editable = isEditable(field);
  const value = stored ? stored.value : field.value;
  return (
    <li className={`mb-field${stored ? " mb-field-edited" : ""}`}>
      <div className="mb-field-head">
        <span className="mb-field-name" title={field.documentation ?? field.summary}>
          {field.name}
        </span>
        {!effect.effective && (
          <span className="mb-badge" title={effect.reason}>
            no effect
          </span>
        )}
        {stored && (
          <button type="button" className="mb-link mb-reset" onClick={onReset} title="Reset to the BML value">
            Reset
          </button>
        )}
      </div>
      {field.summary && <div className="mb-field-summary">{field.summary}</div>}
      <div className="mb-field-editor">
        {field.expression !== undefined ? (
          <code className="mb-expression" title="Derived from an expression; not editable">
            {"${ "}
            {field.expression}
            {" }"}
          </code>
        ) : (
          <ValueEditor
            editor={editor}
            value={value}
            disabled={!editable}
            label={field.name}
            min={field.min}
            max={field.max}
            onChange={onChange}
          />
        )}
      </div>
      {error && <div className="mb-field-error">{error}</div>}
    </li>
  );
}

const NONE = "";

function shortName(fqn: string): string {
  return fqn.slice(fqn.lastIndexOf(".") + 1);
}

function ChoiceRow({ label, title, value, options, disabled, onSelect }: {
  label: string;
  title?: string;
  value: string;
  options: { id: string; label: string }[];
  disabled?: boolean;
  onSelect(id: string): void;
}) {
  return (
    <label className="mb-config-row" title={title}>
      <span className="mb-customizer-title">{label}</span>
      <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onSelect(event.target.value)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Settings above the Block properties: config profile and read-only preset catalogs. */
function CustomizerSettings({ config, chosenProfile, configError, onSelectProfile, catalogs, presetChoice, onSelectCatalog, onSelectPreset }: {
  config: CustomizationConfig | undefined;
  chosenProfile: string | undefined;
  configError: string | undefined;
  onSelectProfile(id: string): void;
  catalogs: readonly PresetCatalog[];
  presetChoice: PresetChoice;
  onSelectCatalog(fqn: string | undefined): void;
  onSelectPreset(id: string | undefined): void;
}) {
  const catalog = catalogs.find((candidate) => candidate.fqn === presetChoice.catalogFqn);
  return (
    <div className="mb-config">
      {config && (
        <ChoiceRow
          label="Config profile"
          title={`Profiles of ${config.configSet}`}
          value={chosenProfile ?? config.defaultProfile}
          options={config.profiles.map((profile) => ({ id: profile.id, label: profile.name ?? profile.id }))}
          onSelect={onSelectProfile}
        />
      )}
      {configError && <div className="mb-field-error">{configError}</div>}
      <ChoiceRow
        label="Block presets"
        title={catalog?.fqn}
        value={catalog?.fqn ?? NONE}
        disabled={catalogs.length === 0}
        options={[
          { id: NONE, label: catalogs.length === 0 ? "None found" : "None" },
          ...catalogs.map((candidate) => ({ id: candidate.fqn, label: shortName(candidate.fqn) })),
        ]}
        onSelect={(fqn) => onSelectCatalog(fqn === NONE ? undefined : fqn)}
      />
      <ChoiceRow
        label="Preset"
        value={presetChoice.presetId ?? NONE}
        disabled={!catalog}
        options={[
          { id: NONE, label: "None" },
          ...(catalog?.presets ?? []).map((preset) => ({ id: preset.id, label: preset.name ?? preset.id })),
        ]}
        onSelect={(id) => onSelectPreset(id === NONE ? undefined : id)}
      />
      {presetChoice.skipped && presetChoice.skipped.length > 0 && (
        <div className="mb-customizer-note">
          Not applied: {presetChoice.skipped.map((entry) => `${entry.property} (${entry.reason})`).join(", ")}
        </div>
      )}
    </div>
  );
}

/** The customizer: the config profile above the Properties section. */
export function Customizer({
  model,
  plan,
  values,
  errors,
  configProfile,
  configError,
  onSelectProfile,
  catalogs,
  presetChoice,
  onSelectCatalog,
  onSelectPreset,
  onChange,
  onReset,
  onResetAll,
}: CustomizerProps) {
  const editors = useMemo(
    () => new Map(model.fields.map((field) => [field.name, editorFor(field, model.types)])),
    [model],
  );
  const edited = Object.keys(values).length;
  return (
    <aside className="mb-customizer" aria-label="Customizer">
      <CustomizerSettings
        config={plan?.config}
        chosenProfile={configProfile}
        configError={configError}
        onSelectProfile={onSelectProfile}
        catalogs={catalogs}
        presetChoice={presetChoice}
        onSelectCatalog={onSelectCatalog}
        onSelectPreset={onSelectPreset}
      />
      <div className="mb-customizer-head">
        <span className="mb-customizer-title">Properties</span>
        {edited > 0 && (
          <button type="button" className="mb-link" onClick={onResetAll}>
            Reset all ({edited})
          </button>
        )}
      </div>
      {!model.typesAvailable && (
        <div className="mb-customizer-note">
          The BlockML extension provides no type descriptions; values are edited as JSON.
        </div>
      )}
      <ul className="mb-fields">
        {model.fields.map((field) => (
          <FieldRow
            key={field.name}
            field={field}
            editor={editors.get(field.name)!}
            plan={plan}
            stored={values[field.name]}
            error={errors[field.name]}
            onChange={(value) => onChange(field, value)}
            onReset={() => onReset(field)}
          />
        ))}
      </ul>
    </aside>
  );
}
