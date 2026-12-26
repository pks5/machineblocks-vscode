import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "@blockml/parser";
import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_COLLECTION, REPORTED_ORIGINS } from "../src/compile/diagnostics";
import { COMPILE_ON_SAVE_SETTING, RENDERABLE_BASE_TYPES } from "../src/compileOnSave";
import {
  AVAILABLE_RENDERERS,
  OPENSCAD_WASM_RENDERER,
  PERSIST_COMPILE_OUTPUT_SETTING,
  RENDERER_SETTING,
} from "../src/settings";
import { LIBRARY_ASSET_DIRECTORY, LIBRARY_PACKAGE } from "../src/preview/libraryAssets";
import { MODEL_RENDERER_ID, PRESETS_RENDERER_ID } from "../src/shared/protocol";
import { DOWNLOAD_3MF, DOWNLOAD_STL } from "../src/webview/exportActions";

const ROOT = resolve(__dirname, "..");
const MODEL_DIR = join(ROOT, "blocks/com/machineblocks/vscode");

interface Literal {
  kind: string;
  value?: unknown;
}
interface Instance {
  memberValues?: Record<string, Literal>;
  aggregationCompositions?: Array<{ aggregationName: string; composition: Composition }>;
}
interface Composition {
  children: Array<{ kind: string; instance?: Instance }>;
}
interface Member {
  name: string;
  kind: string;
  value?: Literal;
  composition?: Composition;
}

function members(file: string): Map<string, Member> {
  const path = join(MODEL_DIR, file);
  const result = parse(readFileSync(path, "utf8"), { filePath: path });
  const block = (result.document as { block: { members: Member[] } }).block;
  return new Map(block.members.map((member) => [member.name, member]));
}

function text(literal: Literal | undefined): string {
  expect(literal?.kind).toBe("literal");
  return String(literal!.value);
}

function instances(composition: Composition | undefined): Instance[] {
  return (composition?.children ?? []).map((child) => child.instance!);
}

function entities(composition: Composition | undefined): string[] {
  return instances(composition).map((instance) => text(instance.memberValues?.value));
}

function nested(instance: Instance, name: string): Composition | undefined {
  return instance.aggregationCompositions?.find((entry) => entry.aggregationName === name)?.composition;
}

function values(instance: Instance): Record<string, string> {
  return Object.fromEntries(
    Object.entries(instance.memberValues ?? {}).map(([key, literal]) => [key, text(literal)]),
  );
}

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(join(ROOT, file))).digest("hex");
}

const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const extension = members("MachineBlocksExtension.bml");

describe("MachineBlocksExtension.bml and package.json", () => {
  it("agree on identity", () => {
    const property = (name: string) => text(extension.get(name)?.value);
    expect(manifest.publisher).toBe(property("publisher"));
    expect(manifest.name).toBe(property("name"));
    expect(manifest.displayName).toBe(property("displayName"));
    expect(manifest.description).toBe(property("description"));
    expect(manifest.version).toBe(property("version"));
    expect(manifest.engines.vscode).toBe(property("enginesVscode"));
    expect(manifest.main).toBe(property("main"));
    expect(manifest.license).toBe(property("license"));
  });

  it("agree on dependencies, categories, and activation", () => {
    expect(manifest.extensionDependencies).toEqual(entities(extension.get("extensionDependencies")?.composition));
    expect(manifest.categories).toEqual(entities(extension.get("categories")?.composition));
    expect(manifest.activationEvents).toEqual(entities(extension.get("activationEvents")?.composition));
  });

  it("agree on settings", () => {
    const settings = instances(extension.get("settings")?.composition).map(values);
    const contributed = manifest.contributes.configuration.properties;
    expect(Object.keys(contributed)).toEqual(settings.map((setting) => setting.key));
    for (const setting of settings) {
      const instance = instances(extension.get("settings")?.composition).find(
        (entry) => text(entry.memberValues?.key) === setting.key,
      )!;
      const enumValues = entities(nested(instance, "enumValues"));
      const enumDescriptions = entities(nested(instance, "enumDescriptions"));
      expect(contributed[setting.key!]).toEqual({
        type: setting.valueKind,
        default: JSON.parse(setting.defaultValue!),
        description: setting.description,
        ...(enumValues.length > 0 ? { enum: enumValues } : {}),
        ...(enumDescriptions.length > 0 ? { enumDescriptions } : {}),
      });
    }
  });

  it("agree on the preview renderers", () => {
    const renderers = instances(extension.get("renderers")?.composition).map((renderer) => {
      const { rendererId, displayName, script, style } = values(renderer);
      const excludeTypes = entities(nested(renderer, "excludeTypes"));
      return {
        id: rendererId,
        displayName,
        baseTypes: entities(nested(renderer, "baseTypes")),
        ...(excludeTypes.length > 0 ? { excludeTypes } : {}),
        script,
        style,
        actions: instances(nested(renderer, "actions")).map((action) => {
          const { actionId, title, icon } = values(action);
          return { id: actionId, title, icon };
        }),
      };
    });
    expect(manifest.contributes.blockmlPreviews).toEqual(renderers);
  });

  it("match the ids the code registers and handles", () => {
    const previews: Array<{ id: string; actions: Array<{ id: string }> }> = manifest.contributes.blockmlPreviews;
    expect(previews.map((preview) => preview.id)).toEqual([MODEL_RENDERER_ID, PRESETS_RENDERER_ID]);
    for (const preview of previews) {
      expect(preview.actions.map((action) => action.id)).toEqual([DOWNLOAD_STL, DOWNLOAD_3MF]);
    }
  });

  it("reference files that the build produces", () => {
    const build = readFileSync(join(ROOT, "scripts/build.mjs"), "utf8");
    for (const preview of manifest.contributes.blockmlPreviews as Array<{ script: string; style: string }>) {
      expect(preview.script).toBe("./media/preview.js");
      expect(preview.style).toBe("./media/preview.css");
    }
    expect(build).toContain('preview: "src/webview/main.tsx"');
    expect(build).toContain('outdir: "media"');
    expect(manifest.main).toBe("./out/extension.js");
    expect(build).toContain('extension: "src/extension.ts"');
    expect(build).toContain('compileWorker: "src/compile/compileWorker.ts"');
  });
});

describe("CompileOutput.bml and GeometryRenderer settings", () => {
  it("matches the persist setting and the only available renderer", () => {
    const compileOutput = members("CompileOutput.bml");
    expect(text(compileOutput.get("settingKey")?.value)).toBe(PERSIST_COMPILE_OUTPUT_SETTING);
    expect(text(compileOutput.get("cliWrite")?.value)).toBe("false");
    expect(manifest.contributes.configuration.properties[RENDERER_SETTING].enum).toEqual(AVAILABLE_RENDERERS);
    expect(manifest.contributes.configuration.properties[RENDERER_SETTING].default).toBe(OPENSCAD_WASM_RENDERER);
    const extensionRenderers = instances(extension.get("geometryRenderers")?.composition).map(values);
    expect(extensionRenderers.map((renderer) => renderer.rendererId)).toEqual(AVAILABLE_RENDERERS);
    expect(extensionRenderers[0]).toMatchObject({
      rendererId: OPENSCAD_WASM_RENDERER,
      compileTarget: "machineblocks-v3-scad",
      reference: "true",
      available: "true",
    });
  });
});

describe("CompileOnSave.bml", () => {
  const compileOnSave = members("CompileOnSave.bml");

  it("matches the code and the contributed setting", () => {
    expect(text(compileOnSave.get("settingKey")?.value)).toBe(COMPILE_ON_SAVE_SETTING);
    expect(manifest.contributes.configuration.properties).toHaveProperty([COMPILE_ON_SAVE_SETTING]);
    expect(text(compileOnSave.get("diagnosticCollection")?.value)).toBe(DIAGNOSTIC_COLLECTION);
    expect(entities(compileOnSave.get("renderableBaseTypes")?.composition)).toEqual(RENDERABLE_BASE_TYPES);
    expect(entities(compileOnSave.get("reportedOrigins")?.composition)).toEqual(REPORTED_ORIGINS);
  });
});

describe("LibraryAssets.bml", () => {
  it("matches the code", () => {
    const assets = members("LibraryAssets.bml");
    expect(text(assets.get("packageName")?.value)).toBe(LIBRARY_PACKAGE);
    expect(text(assets.get("assetDirectory")?.value)).toBe(LIBRARY_ASSET_DIRECTORY);
  });
});

describe("OpenScadRuntime.bml", () => {
  const runtime = members("OpenScadRuntime.bml");
  const property = (name: string) => text(runtime.get(name)?.value);

  it("describes the shipped, unmodified runtime files", () => {
    expect(sha256(property("scriptPath"))).toBe(property("scriptSha256"));
    expect(sha256(property("wasmPath"))).toBe(property("wasmSha256"));
  });

  it("ships the license texts, notices, and source offer", () => {
    for (const file of ["COPYING", "GPL-3.0.txt", "NOTICE.md", "SOURCE.md"]) {
      expect(existsSync(join(ROOT, property("licenseDirectory"), file)), file).toBe(true);
    }
    const source = readFileSync(join(ROOT, property("licenseDirectory"), "SOURCE.md"), "utf8");
    expect(source).toContain(property("sourceRevision"));
    expect(source).toContain(property("archiveUrl"));
    expect(source).toContain(property("archiveSha256"));
  });

  it("is loaded by the webview from the paths it names", () => {
    const main = readFileSync(join(ROOT, "src/webview/main.tsx"), "utf8");
    expect(property("scriptPath")).toBe("./media/openscad/openscad.js");
    expect(property("wasmPath")).toBe("./media/openscad/openscad.wasm");
    expect(main).toContain('"openscad/openscad.js"');
    expect(main).toContain('"openscad/openscad.wasm"');
  });
});
