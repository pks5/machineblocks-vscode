import { describe, expect, it } from "vitest";
import { encodeDefines, type BindingPlan } from "@machineblocks/render-target/customizer";
import type { PropertyDefinition } from "@blockml/bom";
import { customizerField, customizerModel } from "../src/preview/customizerModel";
import type { CustomizerField, TypeDescription } from "../src/shared/customizer";
import { accepts, alternativeIndex, defaultValue, editorFor, typeLabel, type Editor } from "../src/webview/customizer/editors";
import {
  applyPreset,
  editedValues,
  fieldEffect,
  isEditable,
  keptPresetChoice,
  profileChoice,
  retainValues,
  storedFor,
  typeKey,
} from "../src/webview/customizer/values";
import { blockModel } from "./helpers";

const T = "org.blockml.bml.type";

function description(fqn: string, overrides: Partial<TypeDescription> = {}): TypeDescription {
  return { fqn, kind: "primitive", baseTypeChain: [], ...overrides };
}

const types: Record<string, TypeDescription> = {
  [`${T}.Boolean`]: description(`${T}.Boolean`),
  [`${T}.Text`]: description(`${T}.Text`),
  [`${T}.Color`]: description(`${T}.Color`, { primitiveType: `${T}.Text` }),
  [`${T}.Decimal`]: description(`${T}.Decimal`),
  [`${T}.Integer`]: description(`${T}.Integer`),
  "acme.Count": description("acme.Count", { baseTypeChain: [`${T}.Integer`] }),
  "acme.Length": description("acme.Length", { primitiveType: `${T}.Number` }),
  "acme.Auto": description("acme.Auto", { kind: "constant", constantValue: "Auto" }),
  "acme.False": description("acme.False", { kind: "constant", constantValue: false }),
  "acme.CutoutType": description("acme.CutoutType", {
    kind: "enum",
    enumValues: [{ id: "Standard", label: "Standard cutout" }, { id: "None" }],
  }),
  "acme.SizeXYZ": description("acme.SizeXYZ", {
    kind: "struct",
    fields: [
      { name: "x", typeFqn: `${T}.Decimal`, documentation: "Width" },
      { name: "y", type: { kind: "named", fqn: `${T}.Decimal` } },
      { name: "z" },
    ],
  }),
  "acme.Node": description("acme.Node", { kind: "struct", fields: [{ name: "next", typeFqn: "acme.Node" }] }),
  "acme.Empty": description("acme.Empty", { kind: "struct" }),
  "acme.Part": description("acme.Part", { kind: "block" }),
  "acme.List": description("acme.List", { kind: "valueType" }),
};

const field = (overrides: Partial<CustomizerField>): CustomizerField => ({ name: "p", ...overrides });

describe("editorFor", () => {
  it("maps primitives by FQN, primitive type and base types", () => {
    const editor = (typeFqn: string) => editorFor(field({ typeFqn }), types);
    expect(editor(`${T}.Boolean`)).toEqual({ kind: "boolean" });
    expect(editor(`${T}.Color`)).toEqual({ kind: "color" });
    expect(editor(`${T}.Text`)).toEqual({ kind: "text" });
    expect(editor(`${T}.Decimal`)).toEqual({ kind: "number", integer: false });
    expect(editor("acme.Count")).toEqual({ kind: "number", integer: true });
    expect(editor("acme.Length")).toEqual({ kind: "number", integer: false });
  });

  it("maps enums, constants and structs", () => {
    expect(editorFor(field({ typeFqn: "acme.CutoutType" }), types)).toEqual({
      kind: "enum",
      options: [{ id: "Standard", label: "Standard cutout" }, { id: "None", label: "None" }],
    });
    expect(editorFor(field({ typeFqn: "acme.Auto" }), types)).toEqual({ kind: "constant", value: "Auto", label: "Auto" });
    expect(editorFor(field({ typeFqn: "acme.SizeXYZ" }), types)).toEqual({
      kind: "struct",
      fields: [
        { name: "x", editor: { kind: "number", integer: false }, documentation: "Width" },
        { name: "y", editor: { kind: "number", integer: false } },
        { name: "z", editor: { kind: "json", reason: "z has no type." } },
      ],
    });
  });

  it("maps unions with readable alternative labels", () => {
    const editor = editorFor(
      field({
        type: {
          kind: "union",
          alternatives: [
            { kind: "named", fqn: "acme.Auto" },
            { kind: "named", fqn: `${T}.Decimal` },
          ],
        },
      }),
      types,
    );
    expect(editor).toEqual({
      kind: "union",
      alternatives: [
        { label: "Auto", editor: { kind: "constant", value: "Auto", label: "Auto" } },
        { label: "Decimal", editor: { kind: "number", integer: false } },
      ],
    });
  });

  it("falls back to JSON for lists, recursion, missing and unsupported types", () => {
    const reason = (overrides: Partial<CustomizerField>) => {
      const editor = editorFor(field(overrides), types);
      return editor.kind === "json" ? editor.reason : editor.kind;
    };
    expect(reason({ type: { kind: "named", fqn: `${T}.Text`, multiplicity: { min: 0 } } as never })).toBe(
      "Lists are edited as JSON.",
    );
    expect(reason({ type: { kind: "grouped", expression: { kind: "named", fqn: `${T}.Text` }, multiplicity: {} } as never })).toBe(
      "Lists are edited as JSON.",
    );
    expect(reason({ typeFqn: "acme.Missing" })).toBe("No type description for acme.Missing.");
    expect(reason({ typeFqn: "acme.Empty" })).toBe("Empty is recursive or has no fields.");
    expect(reason({ typeFqn: "acme.Part" })).toBe("Part is a block type.");
    expect(reason({ type: { kind: "genericParam", name: "T" } as never })).toBe("The type is not resolved.");
    expect(reason({})).toBe("The property has no type.");
    expect(editorFor(field({ typeFqn: "acme.Node" }), types)).toEqual({
      kind: "struct",
      fields: [{ name: "next", editor: { kind: "json", reason: "Node is recursive or has no fields." } }],
    });
    expect(editorFor(field({ typeFqn: `${T}.Text` }), {})).toMatchObject({ kind: "json" });
  });

  it("maps grouped expressions and anonymous structs", () => {
    expect(editorFor(field({ type: { kind: "grouped", expression: { kind: "named", fqn: `${T}.Boolean` } } as never }), types)).toEqual({
      kind: "boolean",
    });
    expect(
      editorFor(
        field({ type: { kind: "anonymousStruct", fields: [{ name: "a", type: { kind: "named", fqn: `${T}.Text` } }] } as never }),
        types,
      ),
    ).toEqual({ kind: "struct", fields: [{ name: "a", editor: { kind: "text" } }] });
  });
});

describe("typeLabel", () => {
  it("names generic, list, grouped and other expressions", () => {
    expect(
      typeLabel(
        {
          kind: "named",
          fqn: "acme.List",
          typeArguments: [
            { kind: "named", fqn: `${T}.Decimal` },
            { kind: "named", fqn: "acme.Part" },
          ],
          multiplicity: {},
        } as never,
        types,
      ),
    ).toBe("List(Decimal)[]");
    expect(typeLabel({ kind: "named", fqn: "acme.False" }, types)).toBe("false");
    expect(
      typeLabel(
        { kind: "union", alternatives: [{ kind: "named", fqn: "acme.Auto" }, { kind: "named", fqn: `${T}.Text` }] } as never,
        types,
      ),
    ).toBe("Auto | Text");
    expect(typeLabel({ kind: "grouped", expression: { kind: "named", fqn: `${T}.Text` }, multiplicity: {} } as never, types)).toBe(
      "(Text)[]",
    );
    expect(typeLabel({ kind: "grouped", expression: { kind: "named", fqn: `${T}.Text` } } as never, types)).toBe("(Text)");
    expect(typeLabel({ kind: "anonymousStruct", fields: [] } as never, types)).toBe("Struct");
    expect(typeLabel({ kind: "genericParam", name: "T" } as never, types)).toBe("T");
    expect(typeLabel({ kind: "self" } as never, types)).toBe("Self");
  });
});

describe("accepts, alternativeIndex and defaultValue", () => {
  const size: Editor = {
    kind: "struct",
    fields: [
      { name: "x", editor: { kind: "number", integer: false } },
      { name: "y", editor: { kind: "number", integer: false } },
    ],
  };
  const autoOrNumber: Extract<Editor, { kind: "union" }> = {
    kind: "union",
    alternatives: [
      { label: "Decimal", editor: { kind: "number", integer: false } },
      { label: "Auto", editor: { kind: "constant", value: "Auto", label: "Auto" } },
    ],
  };
  const falseOrText: Extract<Editor, { kind: "union" }> = {
    kind: "union",
    alternatives: [
      { label: "false", editor: { kind: "constant", value: false, label: "false" } },
      { label: "Text", editor: { kind: "text" } },
    ],
  };

  it("checks values against editors", () => {
    expect(accepts({ kind: "boolean" }, true)).toBe(true);
    expect(accepts({ kind: "number", integer: true }, 1.5)).toBe(false);
    expect(accepts({ kind: "number", integer: false }, 1.5)).toBe(true);
    expect(accepts({ kind: "color" }, "#FFFFFF")).toBe(true);
    expect(accepts({ kind: "enum", options: [{ id: "A", label: "A" }] }, "B")).toBe(false);
    expect(accepts(size, { x: 1, y: 2 })).toBe(true);
    expect(accepts(size, { x: 1, w: 2 })).toBe(false);
    expect(accepts(size, { x: "1" })).toBe(false);
    expect(accepts(size, [1, 2])).toBe(false);
    expect(accepts(autoOrNumber, "Auto")).toBe(true);
    expect(accepts(autoOrNumber, "Other")).toBe(false);
    expect(accepts({ kind: "json", reason: "" }, Symbol.iterator)).toBe(true);
  });

  it("selects an equal constant before other alternatives", () => {
    expect(alternativeIndex(autoOrNumber, "Auto")).toBe(1);
    expect(alternativeIndex(autoOrNumber, 3)).toBe(0);
    expect(alternativeIndex(falseOrText, false)).toBe(0);
    expect(alternativeIndex(falseOrText, "x")).toBe(1);
    expect(alternativeIndex(falseOrText, 42)).toBe(0);
  });

  it("starts editors from neutral values", () => {
    expect(defaultValue({ kind: "boolean" })).toBe(false);
    expect(defaultValue({ kind: "number", integer: true })).toBe(0);
    expect(defaultValue({ kind: "text" })).toBe("");
    expect(defaultValue({ kind: "color" })).toBe("#000000");
    expect(defaultValue({ kind: "enum", options: [{ id: "A", label: "A" }] })).toBe("A");
    expect(defaultValue({ kind: "enum", options: [] })).toBe("");
    expect(defaultValue(size)).toEqual({ x: 0, y: 0 });
    expect(defaultValue(falseOrText)).toBe(false);
    expect(defaultValue({ kind: "union", alternatives: [] })).toBeNull();
    expect(defaultValue({ kind: "json", reason: "" })).toBeNull();
  });
});

describe("customizer values", () => {
  const size = field({ name: "size", typeFqn: "acme.SizeXYZ", value: { x: 2, y: 4, z: 3 } });
  const height = field({ name: "height", typeFqn: `${T}.Decimal`, expression: "size.z * 3" });
  const locked = field({ name: "locked", typeFqn: `${T}.Boolean`, readOnly: true });

  it("keeps values only for editable properties of the same type", () => {
    const stored = {
      size: { typeKey: typeKey(size), value: { x: 1, y: 1, z: 1 } },
      height: { typeKey: typeKey(height), value: 3 },
      locked: { typeKey: typeKey(locked), value: true },
      gone: { typeKey: "null", value: 1 },
    };
    expect(isEditable(size)).toBe(true);
    expect(isEditable(height)).toBe(false);
    expect(isEditable(locked)).toBe(false);
    expect(retainValues(stored, [size, height, locked])).toEqual({ size: stored.size });
    expect(retainValues(stored, [{ ...size, typeFqn: "acme.Other" }])).toEqual({});
    expect(storedFor({ blockFqn: "a.Brick", values: stored }, "a.Brick", [size])).toEqual({ size: stored.size });
    expect(storedFor({ blockFqn: "a.Plate", values: stored }, "a.Brick", [size])).toEqual({});
    expect(storedFor(undefined, "a.Brick", [size])).toEqual({});
    expect(editedValues({ size: stored.size })).toEqual({ size: { x: 1, y: 1, z: 1 } });
  });

  it("keys inline type expressions by their structure", () => {
    expect(typeKey(field({ type: { kind: "named", fqn: "x" } }))).toBe('{"kind":"named","fqn":"x"}');
    expect(typeKey(field({}))).toBe("null");
  });
});

/** Binding plan of Brick in ../mb-test2 as @machineblocks/cli 0.3.7 reports it. */
const brickPlan: BindingPlan = {
  version: 1,
  block: "com.acme.bml.test.examples.Brick",
  path: "leaf",
  properties: [
    {
      name: "offset",
      status: "notEmitted",
      declaredBy: "com.machineblocks.bml.core.CompositeBlock",
      typeFqn: "com.machineblocks.bml.type.OffsetXYZ",
      reason: "Inherited from com.machineblocks.bml.core.CompositeBlock.",
    },
    {
      name: "size",
      status: "bound",
      declaredBy: "com.acme.bml.test.examples.Brick",
      typeFqn: "com.machineblocks.bml.type.SizeXYZ",
      value: { x: 2, y: 4, z: 3 },
      feeds: ["size"],
      binding: {
        kind: "direct",
        variable: "size",
        codec: {
          kind: "scalar",
          type: "com.machineblocks.bml.type.SizeXYZ",
          shape: { kind: "vector", vectorFields: ["x", "y", "z"] },
        },
      },
      defaults: { size: [2, 4, 3] },
    },
    {
      name: "baseColor",
      status: "bound",
      declaredBy: "com.acme.bml.test.examples.Brick",
      typeFqn: "org.blockml.bml.type.Color",
      value: "#EAC645",
      feeds: ["baseColor"],
      binding: { kind: "direct", variable: "baseColor", codec: { kind: "scalar", type: "org.blockml.bml.type.Color", color: true } },
      defaults: { baseColor: "#EAC645" },
    },
    { name: "height", status: "derived", declaredBy: "x", expression: "size.z * 3" },
    { name: "odd", status: "unsupported", declaredBy: "x" },
  ],
  variables: [{ name: "studs", value: true, source: "native" }],
};

describe("block presets", () => {
  const size = field({ name: "size", typeFqn: "acme.SizeXYZ", value: { x: 2, y: 4, z: 3 } });
  const color = field({ name: "baseColor", typeFqn: `${T}.Color`, value: "#EAC645" });
  const height = field({ name: "height", typeFqn: `${T}.Decimal`, expression: "size.z * 3" });
  const locked = field({ name: "locked", typeFqn: `${T}.Boolean`, readOnly: true });
  const fields = [size, color, height, locked];

  it("overwrites only the properties the preset sets and lists what it skips", () => {
    const edited = { baseColor: { typeKey: typeKey(color), value: "#000000" }, size: { typeKey: typeKey(size), value: 1 } };
    const applied = applyPreset(edited, fields, {
      id: "red",
      name: "Brick 2x4 Red",
      values: { baseColor: "#D65745", height: 9, locked: true, secret: 1 },
      unresolved: [{ property: "offset", reason: "expression" }],
    });
    expect(applied.values).toEqual({
      baseColor: { typeKey: typeKey(color), value: "#D65745" },
      size: { typeKey: typeKey(size), value: 1 },
    });
    expect(applied.skipped).toEqual([
      { property: "height", reason: "derived from an expression" },
      { property: "locked", reason: "read-only" },
      { property: "secret", reason: "not a public property of the Block" },
      { property: "offset", reason: "expression" },
    ]);
    expect(edited.baseColor.value).toBe("#000000");
    expect(applyPreset({}, fields, { id: "s", values: { size: { x: 1, y: 1, z: 3 } } })).toEqual({
      values: { size: { typeKey: typeKey(size), value: { x: 1, y: 1, z: 3 } } },
      skipped: [],
    });
  });

  it("keeps the preset choice only while the catalogs list it", () => {
    const catalogs = [{ fqn: "a.P", uri: "file:///P.bml", presets: [{ id: "x", values: {} }] }];
    const choice = { catalogFqn: "a.P", presetId: "x", skipped: [] };
    expect(keptPresetChoice(catalogs, choice)).toBe(choice);
    expect(keptPresetChoice(catalogs, { catalogFqn: "a.P", presetId: "gone" })).toEqual({ catalogFqn: "a.P" });
    expect(keptPresetChoice([], choice)).toEqual({});
    expect(keptPresetChoice(catalogs, {})).toEqual({});
  });
});

describe("fieldEffect and encoding", () => {
  it("marks properties the renderer does not apply", () => {
    expect(fieldEffect(brickPlan, "size")).toEqual({ effective: true, status: "bound" });
    expect(fieldEffect(brickPlan, "offset")).toEqual({
      effective: false,
      status: "notEmitted",
      reason: "Inherited from com.machineblocks.bml.core.CompositeBlock.",
    });
    expect(fieldEffect(brickPlan, "height").reason).toBe("Derived from size.z * 3.");
    expect(fieldEffect(brickPlan, "odd").reason).toBe("unsupported");
    expect(fieldEffect(brickPlan, "missing").reason).toBe("The binding plan does not list this property.");
    expect(fieldEffect(undefined, "size").reason).toBe("The renderer provides no binding plan for this definition.");
  });

  it("translates edited Brick values into OpenSCAD defines", () => {
    const result = encodeDefines(brickPlan, { size: { x: 4, y: 2, z: 1 }, baseColor: "#FF0000", offset: { x: 1 } });
    expect(result.defines).toEqual({ size: [4, 2, 1], baseColor: "#FF0000" });
    expect(result.ignored.map((value) => value.property)).toEqual(["offset"]);
    expect(encodeDefines(brickPlan, { size: { x: 1 } }).errors).toMatchObject([
      { source: "property", property: "size", message: "size: Struct is missing y." },
    ]);
  });

  const config = {
    configSet: "com.acme.bml.test.DefaultConfigSet",
    profiles: [{ id: "fine", name: "Fine" }, { id: "standard", name: "Standard" }],
    defaultProfile: "fine",
    variable: "configProfile",
  };

  it("keeps a profile choice only while the plan offers it and it is not the default", () => {
    expect(profileChoice(config, "standard")).toBe("standard");
    expect(profileChoice(config, "fine")).toBeUndefined();
    expect(profileChoice(config, "gone")).toBeUndefined();
    expect(profileChoice(config, undefined)).toBeUndefined();
    expect(profileChoice(undefined, "standard")).toBeUndefined();
  });

  it("passes the chosen profile to the renderer without knowing its variable", () => {
    const withConfig = { ...brickPlan, config };
    expect(encodeDefines(withConfig, {}, { configProfile: "standard" }).defines).toEqual({ configProfile: "standard" });
    expect(encodeDefines(brickPlan, {}, { configProfile: "standard" }).errors).toMatchObject([{ source: "config" }]);
  });
});

describe("customizerModel", () => {
  const property = (overrides: Partial<PropertyDefinition>): PropertyDefinition =>
    ({ kind: "property", name: "p", ...overrides }) as PropertyDefinition;
  const constraint = (typeFqn: string, value: unknown) => ({ typeFqn, memberValues: { value } });

  it("reads values, expressions, docs, bounds and read-only flags", () => {
    expect(
      customizerField(
        property({
          name: "size",
          typeFqn: "acme.SizeXYZ",
          value: { kind: "literal", value: { x: 2 } },
          summaries: [{ text: " Size " }],
          documentations: [{ text: "Grid units." }],
          constraints: [
            constraint("org.blockml.bml.constraint.Min", { kind: "literal", value: 1 }),
            constraint("org.blockml.bml.constraint.Max", { kind: "literal", value: 9 }),
          ],
          readOnly: true,
        } as never),
      ),
    ).toEqual({
      name: "size",
      typeFqn: "acme.SizeXYZ",
      value: { x: 2 },
      summary: "Size",
      documentation: "Grid units.",
      min: 1,
      max: 9,
      readOnly: true,
    });
    const inline = { kind: "named", fqn: "x" } as const;
    expect(customizerField(property({ type: inline, value: { kind: "expression", raw: "a + 1" } } as never))).toEqual({
      name: "p",
      type: inline,
      expression: "a + 1",
    });
    expect(customizerField(property({ value: { kind: "interpolated", raw: "${a}" } } as never)).expression).toBe("${a}");
    expect(customizerField(property({ value: { kind: "address", address: { raw: "@a" } } } as never)).expression).toBe("@a");
    expect(
      customizerField(
        property({
          summaries: [{ text: " " }],
          constraints: [constraint("org.blockml.bml.constraint.Min", { kind: "expression", raw: "x" })],
        } as never),
      ),
    ).toEqual({ name: "p" });
  });

  it("lists public effective properties with the type descriptions", () => {
    const model = blockModel("/ws/Brick.bml", {
      effectiveMembers: [
        property({ name: "size" }),
        property({ name: "hidden", visibility: "private" } as never),
        property({ name: "shown", visibility: "public" } as never),
        { kind: "slot", name: "children" } as never,
      ],
      typeDescriptions: { [`${T}.Text`]: types[`${T}.Text`]! },
    });
    expect(customizerModel(model, "a.Brick")).toEqual({
      blockFqn: "a.Brick",
      fields: [{ name: "size" }, { name: "shown" }],
      types: { [`${T}.Text`]: types[`${T}.Text`] },
      typesAvailable: true,
    });
    expect(customizerModel(blockModel("/ws/Brick.bml"), "a.Brick")).toEqual({
      blockFqn: "a.Brick",
      fields: [],
      types: {},
      typesAvailable: false,
    });
  });
});
