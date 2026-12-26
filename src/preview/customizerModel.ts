import type { BlockInstance, MemberDefinition, MemberValue, PropertyDefinition } from "@blockml/bom";
import type { BlockModel } from "../blockmlApi";
import type { CustomizerField, CustomizerModel } from "../shared/customizer";

const MIN_CONSTRAINT = "org.blockml.bml.constraint.Min";
const MAX_CONSTRAINT = "org.blockml.bml.constraint.Max";

function isProperty(member: MemberDefinition): member is PropertyDefinition {
  return member.kind === "property";
}

function isPublic(property: PropertyDefinition): boolean {
  return property.visibility === undefined || property.visibility === "public";
}

function constraintNumber(constraints: BlockInstance[] | undefined, typeFqn: string): number | undefined {
  const value = constraints?.find((constraint) => constraint.typeFqn === typeFqn)?.memberValues.value;
  return value?.kind === "literal" && typeof value.value === "number" ? value.value : undefined;
}

function valueFields(value: MemberValue | undefined): Pick<CustomizerField, "value" | "expression"> {
  switch (value?.kind) {
    case "literal":
      return { value: value.value };
    case "expression":
    case "interpolated":
      return { expression: value.raw };
    case "address":
      return { expression: value.address.raw };
    default:
      return {};
  }
}

export function customizerField(property: PropertyDefinition): CustomizerField {
  const field: CustomizerField = { name: property.name, ...valueFields(property.value) };
  if (property.typeFqn) {
    field.typeFqn = property.typeFqn;
  }
  if (property.type) {
    field.type = property.type;
  }
  const summary = property.summaries?.[0]?.text.trim();
  if (summary) {
    field.summary = summary;
  }
  const documentation = property.documentations?.[0]?.text.trim();
  if (documentation) {
    field.documentation = documentation;
  }
  const min = constraintNumber(property.constraints, MIN_CONSTRAINT);
  if (min !== undefined) {
    field.min = min;
  }
  const max = constraintNumber(property.constraints, MAX_CONSTRAINT);
  if (max !== undefined) {
    field.max = max;
  }
  if (property.readOnly) {
    field.readOnly = true;
  }
  return field;
}

/** Customizer input of a block model: its public effective properties and type descriptions. */
export function customizerModel(model: BlockModel, blockFqn: string): CustomizerModel {
  return {
    blockFqn,
    fields: (model.effectiveMembers ?? []).filter(isProperty).filter(isPublic).map(customizerField),
    types: model.typeDescriptions ?? {},
    typesAvailable: model.typeDescriptions !== undefined,
  };
}
