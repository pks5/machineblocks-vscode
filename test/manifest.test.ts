import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "@blockml/parser";
import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_COLLECTION, REPORTED_ORIGINS } from "../src/compile/diagnostics";
import { COMPILE_ON_SAVE_SETTING, RENDERABLE_BASE_TYPES } from "../src/compileOnSave";
import { DEFAULT_ENGINE_ID, GEOMETRY_ENGINES } from "../src/engine/catalog";
import {
  ENGINE_STORAGE_DIRECTORY,
  ENGINE_UPDATE_CHECK_INTERVAL_HOURS,
  ENGINE_UPDATE_CHECK_STATE_KEY,
} from "../src/engine/geometryEngines";
import { NPM_REGISTRY } from "../src/engine/installer";
import {
  GEOMETRY_ENGINE_PATH_SETTING,
  GEOMETRY_ENGINE_SETTING,
  PERSIST_COMPILE_OUTPUT_SETTING,
} from "../src/settings";
import { INIT_COMMAND, UPDATE_COMMAND } from "../src/projectCommands";
import { CLI_BIN, CLI_PACKAGE } from "../src/cli/runCli";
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
    expect(manifest.repository).toEqual({
      type: property("repositoryType"),
      url: property("repositoryUrl"),
    });
    expect(manifest.icon).toBe(property("icon"));
  });

  it("agree on dependencies, categories, and activation", () => {
    expect(manifest.extensionDependencies).toEqual(entities(extension.get("extensionDependencies")?.composition));
    expect(manifest.categories).toEqual(entities(extension.get("categories")?.composition));
    expect(manifest.activationEvents).toEqual(entities(extension.get("activationEvents")?.composition));
  });

  it("agree on commands", () => {
    const contributed = instances(extension.get("commands")?.composition).map(values);
    expect(manifest.contributes.commands).toEqual(
      contributed.map((command) => ({
        command: command.command,
        title: command.title,
        category: command.category,
      })),
    );
    expect(contributed.map((command) => command.command)).toEqual([INIT_COMMAND, UPDATE_COMMAND]);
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

  it("ships the Apache License 2.0 text", () => {
    expect(manifest.license).toBe("Apache-2.0");
    const license = readFileSync(join(ROOT, "LICENSE"), "utf8");
    expect(license).toContain("Apache License");
    expect(license).toContain("Version 2.0, January 2004");
    expect(license).toContain("http://www.apache.org/licenses/LICENSE-2.0");
  });

  it("ships the Marketplace PNG icon", () => {
    expect(manifest.icon).toBe("icons/machineblocks.png");
    const icon = readFileSync(join(ROOT, manifest.icon));
    expect(icon.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(icon.readUInt32BE(16)).toBeGreaterThanOrEqual(128);
    expect(icon.readUInt32BE(20)).toBeGreaterThanOrEqual(128);
  });
});

describe("CompileOutput.bml", () => {
  it("matches the persist setting", () => {
    const compileOutput = members("CompileOutput.bml");
    expect(text(compileOutput.get("settingKey")?.value)).toBe(PERSIST_COMPILE_OUTPUT_SETTING);
    expect(text(compileOutput.get("cliWrite")?.value)).toBe("false");
  });
});

describe("EngineInstallation.bml and the geometry engine catalog", () => {
  const installation = members("EngineInstallation.bml");
  const property = (name: string) => text(installation.get(name)?.value);
  const settings = manifest.contributes.configuration.properties;

  it("matches the settings, the registry, and the storage directory", () => {
    expect(property("settingKey")).toBe(GEOMETRY_ENGINE_SETTING);
    expect(property("localPathSettingKey")).toBe(GEOMETRY_ENGINE_PATH_SETTING);
    expect(property("registry")).toBe(NPM_REGISTRY);
    expect(property("storageDirectory")).toBe(ENGINE_STORAGE_DIRECTORY);
    expect(property("updateCheckIntervalHours")).toBe(String(ENGINE_UPDATE_CHECK_INTERVAL_HOURS));
    expect(property("updateCheckStateKey")).toBe(ENGINE_UPDATE_CHECK_STATE_KEY);
  });

  it("offers every known engine in the setting, the first as default", () => {
    const known = instances(extension.get("geometryEngines")?.composition).map(values);
    expect(
      GEOMETRY_ENGINES.map(({ id, displayName, packageName, versionRange, compileTarget }) => ({
        engineId: id,
        displayName,
        packageName,
        versionRange,
        compileTarget,
      })),
    ).toEqual(known);
    expect(settings[GEOMETRY_ENGINE_SETTING].enum).toEqual(GEOMETRY_ENGINES.map((engine) => engine.id));
    expect(settings[GEOMETRY_ENGINE_SETTING].default).toBe(DEFAULT_ENGINE_ID);
    expect(settings[GEOMETRY_ENGINE_PATH_SETTING].default).toBe("");
  });
});

describe("ProjectCommands.bml", () => {
  const projectCommands = members("ProjectCommands.bml");

  it("matches the command ids and the shipped CLI binary", () => {
    expect(text(projectCommands.get("initCommand")?.value)).toBe(INIT_COMMAND);
    expect(text(projectCommands.get("updateCommand")?.value)).toBe(UPDATE_COMMAND);
    expect(text(projectCommands.get("cliPackage")?.value)).toBe(CLI_PACKAGE);
    expect(text(projectCommands.get("cliBin")?.value)).toBe(CLI_BIN);
    expect(manifest.activationEvents).toEqual(
      expect.arrayContaining([`onCommand:${INIT_COMMAND}`, `onCommand:${UPDATE_COMMAND}`]),
    );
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
