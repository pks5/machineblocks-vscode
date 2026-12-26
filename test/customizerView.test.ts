import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BindingPlan } from "@machineblocks/render-target/customizer";
import type { CustomizerModel, TypeDescription } from "../src/shared/customizer";
import { Customizer, type CustomizerProps } from "../src/webview/customizer/Customizer";
import { typeKey } from "../src/webview/customizer/values";

const T = "org.blockml.bml.type";
const primitive = (fqn: string, primitiveType?: string): TypeDescription => ({
  fqn,
  kind: "primitive",
  baseTypeChain: [],
  ...(primitiveType ? { primitiveType } : {}),
});

const types: Record<string, TypeDescription> = {
  [`${T}.Boolean`]: primitive(`${T}.Boolean`),
  [`${T}.Text`]: primitive(`${T}.Text`),
  [`${T}.Color`]: primitive(`${T}.Color`),
  [`${T}.Decimal`]: primitive(`${T}.Decimal`),
  "acme.Auto": { fqn: "acme.Auto", kind: "constant", baseTypeChain: [], constantValue: "Auto" },
  "acme.Cutout": {
    fqn: "acme.Cutout",
    kind: "enum",
    baseTypeChain: [],
    enumValues: [{ id: "Standard" }, { id: "None", label: "No cutout" }],
  },
  "acme.Size": {
    fqn: "acme.Size",
    kind: "struct",
    baseTypeChain: [],
    fields: [
      { name: "x", typeFqn: `${T}.Decimal`, documentation: "Width" },
      { name: "y", typeFqn: `${T}.Decimal` },
    ],
  },
};

const autoOrDecimal = {
  kind: "union" as const,
  alternatives: [
    { kind: "named" as const, fqn: "acme.Auto" },
    { kind: "named" as const, fqn: `${T}.Decimal` },
  ],
};

const model: CustomizerModel = {
  blockFqn: "a.Brick",
  types,
  typesAvailable: true,
  fields: [
    { name: "size", typeFqn: "acme.Size", value: { x: 2, y: 4 }, summary: "Grid size", documentation: "In studs." },
    { name: "studs", typeFqn: `${T}.Boolean`, value: true },
    { name: "label", typeFqn: `${T}.Text`, value: "A" },
    { name: "baseColor", typeFqn: `${T}.Color`, value: "#EAC645" },
    { name: "odd", typeFqn: `${T}.Color`, value: "red" },
    { name: "cutout", typeFqn: "acme.Cutout", value: "Standard" },
    { name: "legacy", typeFqn: "acme.Cutout", value: "Old" },
    { name: "height", type: autoOrDecimal, value: "Auto" },
    { name: "depth", type: autoOrDecimal, value: 2.5, min: 0, max: 10 },
    { name: "tags", type: { kind: "named", fqn: `${T}.Text`, multiplicity: {} } as never, value: ["a"] },
    { name: "unset", typeFqn: "acme.Missing" },
    { name: "flag", typeFqn: "acme.Auto", value: "Auto" },
    { name: "derived", typeFqn: `${T}.Decimal`, expression: "size.x * 2" },
    { name: "locked", typeFqn: `${T}.Boolean`, value: false, readOnly: true },
  ],
};

const plan: BindingPlan = {
  version: 1,
  block: "a.Brick",
  path: "leaf",
  variables: [],
  properties: [
    { name: "size", status: "bound", declaredBy: "a.Brick" },
    { name: "studs", status: "notEmitted", declaredBy: "x", reason: "Inherited." },
  ],
};

function render(overrides: Partial<CustomizerProps> = {}): string {
  return renderToStaticMarkup(
    createElement(Customizer, {
      model,
      plan,
      values: {},
      errors: {},
      onSelectProfile: vi.fn(),
      catalogs: [],
      presetChoice: {},
      onSelectCatalog: vi.fn(),
      onSelectPreset: vi.fn(),
      onChange: vi.fn(),
      onReset: vi.fn(),
      onResetAll: vi.fn(),
      ...overrides,
    }),
  );
}

describe("Customizer", () => {
  it("renders one row per property with an editor for its type", () => {
    const html = render();
    expect(html.match(/class="mb-field(?: [^"]*)?"/g)).toHaveLength(model.fields.length);
    expect(html).toContain('aria-label="size.x"');
    expect(html).toContain('title="Width"');
    expect(html).toContain('aria-label="studs" checked=""');
    expect(html).toContain('type="color" aria-label="baseColor picker" value="#EAC645"');
    expect(html).toContain('aria-label="odd picker" value="#000000"');
    expect(html).toContain('<option value="None">No cutout</option>');
    expect(html).toContain('<option value="">Old</option>');
    expect(html).toContain('aria-label="height kind"');
    expect(html).toContain('aria-label="depth" step="any" min="0" max="10" value="2.5"');
    expect(html).toContain("[&quot;a&quot;]");
    expect(html).toContain('<span class="mb-constant">Auto</span>');
    expect(html).toContain("size.x * 2");
    expect(html).toContain('aria-label="locked" disabled=""');
    expect(html).toContain('title="In studs."');
    expect(html).toContain("Grid size");
  });

  it("marks properties without effect and shows edits, errors and resets", () => {
    const html = render({
      values: { label: { typeKey: typeKey(model.fields[2]!), value: "B" } },
      errors: { label: "label: Not printable." },
    });
    expect(html).toContain('<span class="mb-badge" title="Inherited.">no effect</span>');
    expect(html).not.toMatch(/size<\/span><span class="mb-badge"/);
    expect(html).toContain('class="mb-field mb-field-edited"');
    expect(html).toContain('aria-label="label" value="B"');
    expect(html).toContain("label: Not printable.");
    expect(html).toContain("Reset all (1)");
    expect(html).not.toContain("type descriptions");
  });

  it("shows the config profile choice above the properties only when the plan has a config", () => {
    const config = {
      configSet: "a.DefaultConfigSet",
      profiles: [{ id: "fine", name: "Fine" }, { id: "standard" }],
      defaultProfile: "fine",
      variable: "configProfile",
    };
    const html = render({ plan: { ...plan, config }, configProfile: "standard", configError: "configProfile: Unknown." });
    expect(html.indexOf("Config profile")).toBeLessThan(html.indexOf("Properties"));
    expect(html).toContain('title="Profiles of a.DefaultConfigSet"');
    expect(html).toContain('<option value="fine">Fine</option><option value="standard" selected="">standard</option>');
    expect(html).toContain("configProfile: Unknown.");
    expect(render({ plan: { ...plan, config } })).toContain('<option value="fine" selected="">Fine</option>');
    expect(render()).not.toContain("Config profile");
  });

  it("offers read-only preset catalogs and their presets next to the config profile", () => {
    const empty = render();
    expect(empty).toContain('aria-label="Block presets" disabled=""');
    expect(empty).toContain("None found");
    expect(empty).toContain('aria-label="Preset" disabled=""');

    const catalogs = [
      {
        fqn: "a.BrickPresets",
        uri: "file:///a/BrickPresets.bml",
        presets: [{ id: "b1", name: "Brick 1x1", values: {} }, { id: "b2", values: {} }],
      },
      { fqn: "b.MorePresets", uri: "file:///b/MorePresets.bml", presets: [] },
    ];
    const none = render({ catalogs });
    expect(none).toContain('<option value="" selected="">None</option><option value="a.BrickPresets">BrickPresets</option>');
    expect(none).toContain('aria-label="Preset" disabled=""');

    const chosen = render({
      catalogs,
      presetChoice: { catalogFqn: "a.BrickPresets", presetId: "b2", skipped: [{ property: "height", reason: "read-only" }] },
    });
    expect(chosen).toContain('title="a.BrickPresets"');
    expect(chosen).toContain('<option value="b1">Brick 1x1</option><option value="b2" selected="">b2</option>');
    expect(chosen).toContain("Not applied: height (read-only)");
    expect(chosen.indexOf("Preset")).toBeLessThan(chosen.indexOf("Properties"));
  });

  it("explains JSON editing without type descriptions", () => {
    const html = render({ model: { ...model, types: {}, typesAvailable: false }, plan: undefined });
    expect(html).toContain("provides no type descriptions");
    expect(html).not.toContain("Reset all");
  });
});
