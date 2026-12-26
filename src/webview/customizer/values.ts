import type { BindingPlan, BindingStatus, PlanConfig } from "@machineblocks/render-target/customizer";
import type { CustomizerField } from "../../shared/customizer";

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
