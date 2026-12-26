import type { CustomizerField, TypeDescription, TypeExpression } from "../../shared/customizer";

const BOOLEAN = "org.blockml.bml.type.Boolean";
const INTEGER = "org.blockml.bml.type.Integer";
const NUMBER = "org.blockml.bml.type.Number";
const DECIMAL = "org.blockml.bml.type.Decimal";
const COLOR = "org.blockml.bml.type.Color";

export interface EnumOption {
  id: string;
  label: string;
}

export interface StructEditorField {
  name: string;
  editor: Editor;
  documentation?: string;
}

export interface UnionAlternative {
  label: string;
  editor: Editor;
}

/** Editor of a BML value, chosen from its type expression and the type descriptions. */
export type Editor =
  | { kind: "boolean" }
  | { kind: "number"; integer: boolean }
  | { kind: "text" }
  | { kind: "color" }
  | { kind: "enum"; options: EnumOption[] }
  | { kind: "struct"; fields: StructEditorField[] }
  | { kind: "constant"; value: unknown; label: string }
  | { kind: "union"; alternatives: UnionAlternative[] }
  | { kind: "json"; reason: string };

type Types = Readonly<Record<string, TypeDescription>>;

function shortName(fqn: string): string {
  return fqn.slice(fqn.lastIndexOf(".") + 1);
}

/** Readable name of a type expression, for union choices. */
export function typeLabel(expression: TypeExpression, types: Types): string {
  switch (expression.kind) {
    case "named": {
      const description = types[expression.fqn];
      if (description?.kind === "constant") {
        return String(description.constantValue);
      }
      const args = (expression.typeArguments ?? []).filter((arg) => {
        const kind = arg.kind === "named" ? types[arg.fqn]?.kind : undefined;
        return kind !== "block";
      });
      const name = args.length > 0
        ? `${shortName(expression.fqn)}(${args.map((arg) => typeLabel(arg, types)).join(", ")})`
        : shortName(expression.fqn);
      return expression.multiplicity ? `${name}[]` : name;
    }
    case "union":
      return expression.alternatives.map((alternative) => typeLabel(alternative, types)).join(" | ");
    case "grouped":
      return `(${typeLabel(expression.expression, types)})${expression.multiplicity ? "[]" : ""}`;
    case "anonymousStruct":
      return "Struct";
    case "genericParam":
      return expression.name;
    default:
      return "Self";
  }
}

function primitiveEditor(description: TypeDescription): Editor {
  const chain = [description.fqn, description.primitiveType, ...description.baseTypeChain];
  if (chain.includes(BOOLEAN)) {
    return { kind: "boolean" };
  }
  if (chain.includes(COLOR)) {
    return { kind: "color" };
  }
  if (chain.includes(INTEGER)) {
    return { kind: "number", integer: true };
  }
  if (chain.includes(DECIMAL) || chain.includes(NUMBER)) {
    return { kind: "number", integer: false };
  }
  return { kind: "text" };
}

function namedEditor(fqn: string, types: Types, seen: ReadonlySet<string>): Editor {
  const description = types[fqn];
  if (!description) {
    return { kind: "json", reason: `No type description for ${fqn}.` };
  }
  switch (description.kind) {
    case "primitive":
      return primitiveEditor(description);
    case "enum":
      return {
        kind: "enum",
        options: (description.enumValues ?? []).map((value) => ({ id: value.id, label: value.label ?? value.id })),
      };
    case "constant":
      return { kind: "constant", value: description.constantValue, label: String(description.constantValue) };
    case "struct": {
      if (seen.has(fqn) || !description.fields) {
        return { kind: "json", reason: `${shortName(fqn)} is recursive or has no fields.` };
      }
      const inner = new Set(seen).add(fqn);
      return {
        kind: "struct",
        fields: description.fields.map((field) => ({
          name: field.name,
          editor: field.type
            ? expressionEditor(field.type, types, inner)
            : field.typeFqn
              ? namedEditor(field.typeFqn, types, inner)
              : { kind: "json", reason: `${field.name} has no type.` },
          ...(field.documentation ? { documentation: field.documentation } : {}),
        })),
      };
    }
    default:
      return { kind: "json", reason: `${shortName(fqn)} is a ${description.kind} type.` };
  }
}

function expressionEditor(expression: TypeExpression, types: Types, seen: ReadonlySet<string>): Editor {
  switch (expression.kind) {
    case "named":
      return expression.multiplicity
        ? { kind: "json", reason: "Lists are edited as JSON." }
        : namedEditor(expression.fqn, types, seen);
    case "grouped":
      return expression.multiplicity
        ? { kind: "json", reason: "Lists are edited as JSON." }
        : expressionEditor(expression.expression, types, seen);
    case "union":
      return {
        kind: "union",
        alternatives: expression.alternatives.map((alternative) => ({
          label: typeLabel(alternative, types),
          editor: expressionEditor(alternative, types, seen),
        })),
      };
    case "anonymousStruct":
      return {
        kind: "struct",
        fields: expression.fields.map((field) => ({ name: field.name, editor: expressionEditor(field.type, types, seen) })),
      };
    default:
      return { kind: "json", reason: "The type is not resolved." };
  }
}

/** The editor of a customizer field. Without type descriptions every field is edited as JSON. */
export function editorFor(field: CustomizerField, types: Types): Editor {
  const expression: TypeExpression | undefined =
    field.type ?? (field.typeFqn ? { kind: "named", fqn: field.typeFqn } : undefined);
  return expression ? expressionEditor(expression, types, new Set()) : { kind: "json", reason: "The property has no type." };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** True when the editor can show the value. */
export function accepts(editor: Editor, value: unknown): boolean {
  switch (editor.kind) {
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && (!editor.integer || Number.isInteger(value));
    case "text":
    case "color":
      return typeof value === "string";
    case "enum":
      return typeof value === "string" && editor.options.some((option) => option.id === value);
    case "constant":
      return sameValue(editor.value, value);
    case "struct":
      return isPlainObject(value) &&
        Object.keys(value).every((key) => editor.fields.some((field) => field.name === key)) &&
        editor.fields.every((field) => !(field.name in value) || accepts(field.editor, value[field.name]));
    case "union":
      return editor.alternatives.some((alternative) => accepts(alternative.editor, value));
    case "json":
      return true;
  }
}

/** Index of the union alternative a value belongs to: an equal constant first, then the first that accepts it. */
export function alternativeIndex(editor: Extract<Editor, { kind: "union" }>, value: unknown): number {
  const constant = editor.alternatives.findIndex(
    (alternative) => alternative.editor.kind === "constant" && accepts(alternative.editor, value),
  );
  if (constant >= 0) {
    return constant;
  }
  const index = editor.alternatives.findIndex(
    (alternative) => alternative.editor.kind !== "constant" && accepts(alternative.editor, value),
  );
  return Math.max(index, 0);
}

/** A value the editor starts from when nothing else is known. */
export function defaultValue(editor: Editor): unknown {
  switch (editor.kind) {
    case "boolean":
      return false;
    case "number":
      return 0;
    case "text":
      return "";
    case "color":
      return "#000000";
    case "enum":
      return editor.options[0]?.id ?? "";
    case "constant":
      return editor.value;
    case "struct":
      return Object.fromEntries(editor.fields.map((field) => [field.name, defaultValue(field.editor)]));
    case "union":
      return editor.alternatives[0] ? defaultValue(editor.alternatives[0].editor) : null;
    case "json":
      return null;
  }
}
