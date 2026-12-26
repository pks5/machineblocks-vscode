import type { BindingPlan, BindingStatus, PlanConfig } from "@machineblocks/render-target/customizer";
import type { CustomizerField, PresetCatalog, ResolvedPreset } from "../../shared/customizer";

/** An edited value with the type it was edited for. */
export interface StoredValue {
  typeKey: string;
  value: unknown;
}

export type StoredValues = Record<string, StoredValue>;

/** Edited values of one previewed definition, kept in the BlockML preview state. */
export interface StoredCustomizer {
  blockFqn: string;
  values: StoredValues;
  /** Chosen config profile id, when it is not the plan's default. */
  configProfile?: string;
}

/** The chosen profile while the plan still offers it; the default profile counts as no choice. */
export function profileChoice(config: PlanConfig | undefined, chosen: string | undefined): string | undefined {
  return chosen !== undefined &&
    chosen !== config?.defaultProfile &&
    config?.profiles.some((profile) => profile.id === chosen)
    ? chosen
    : undefined;
}

export function typeKey(field: CustomizerField): string {
  return JSON.stringify(field.type ?? field.typeFqn ?? null);
}

export function isEditable(field: CustomizerField): boolean {
  return field.expression === undefined && !field.readOnly;
}

/** Edited values whose property still exists with the same type and is still editable. */
export function retainValues(stored: StoredValues, fields: readonly CustomizerField[]): StoredValues {
  const kept: StoredValues = {};
  for (const field of fields) {
    const entry = stored[field.name];
    if (entry && entry.typeKey === typeKey(field) && isEditable(field)) {
      kept[field.name] = entry;
    }
  }
  return kept;
}

/** Stored values of this definition, or none when the state belongs to another one. */
export function storedFor(
  stored: StoredCustomizer | undefined,
  blockFqn: string,
  fields: readonly CustomizerField[],
): StoredValues {
  return stored?.blockFqn === blockFqn ? retainValues(stored.values, fields) : {};
}

export interface AppliedPreset {
  values: StoredValues;
  /** Preset properties that were not written, with the reason. */
  skipped: { property: string; reason: string }[];
}

/** Writes the preset's values into the edited values; properties the preset does not set stay. */
export function applyPreset(
  stored: StoredValues,
  fields: readonly CustomizerField[],
  preset: ResolvedPreset,
): AppliedPreset {
  const values = { ...stored };
  const skipped: AppliedPreset["skipped"] = [];
  for (const [property, value] of Object.entries(preset.values)) {
    const field = fields.find((candidate) => candidate.name === property);
    if (!field) {
      skipped.push({ property, reason: "not a public property of the Block" });
    } else if (!isEditable(field)) {
      skipped.push({ property, reason: field.expression !== undefined ? "derived from an expression" : "read-only" });
    } else {
      values[property] = { typeKey: typeKey(field), value };
    }
  }
  skipped.push(...(preset.unresolved ?? []));
  return { values, skipped };
}

/** Catalog and preset chosen in the open preview; never stored. */
export interface PresetChoice {
  catalogFqn?: string;
  presetId?: string;
  skipped?: AppliedPreset["skipped"];
}

/** The choice while the catalogs still list it; otherwise as much of it as remains. */
export function keptPresetChoice(catalogs: readonly PresetCatalog[], choice: PresetChoice): PresetChoice {
  const catalog = catalogs.find((candidate) => candidate.fqn === choice.catalogFqn);
  if (!catalog) {
    return {};
  }
  return catalog.presets.some((preset) => preset.id === choice.presetId) ? choice : { catalogFqn: catalog.fqn };
}

/** Property name to value, as encodeDefines takes them. */
export function editedValues(stored: StoredValues): Record<string, unknown> {
  return Object.fromEntries(Object.entries(stored).map(([name, entry]) => [name, entry.value]));
}

export interface FieldEffect {
  /** True when the renderer applies a value of this property. */
  effective: boolean;
  status?: BindingStatus;
  reason?: string;
}

/** Whether the renderer applies a property, from the binding plan. */
export function fieldEffect(plan: BindingPlan | undefined, name: string): FieldEffect {
  if (!plan) {
    return { effective: false, reason: "The renderer provides no binding plan for this definition." };
  }
  const binding = plan.properties.find((property) => property.name === name);
  if (!binding) {
    return { effective: false, reason: "The binding plan does not list this property." };
  }
  if (binding.status === "bound") {
    return { effective: true, status: binding.status };
  }
  return {
    effective: false,
    status: binding.status,
    reason: binding.reason ?? (binding.expression ? `Derived from ${binding.expression}.` : binding.status),
  };
}
