import { vi } from "vitest";
import type { BlockInfo, BlockModel, BlockmlExtensionApi } from "../src/blockmlApi";
import type { CompileOptions, CompileReport, Compiler } from "../src/compile/types";

export const ENGINE = { id: "openscad-wasm", compileTarget: "machineblocks-v3-scad" };
export const ROOT = "/ws/project";
export const BLOCKS = `${ROOT}/blocks/com/acme/examples`;
export const OUT = `${ROOT}/scad/com/acme/examples`;

export function report(overrides: Partial<CompileReport> = {}): CompileReport {
  return {
    success: true,
    target: "machineblocks-v3-scad",
    rootDir: ROOT,
    outDir: `${ROOT}/scad`,
    written: false,
    diagnostics: [],
    files: [],
    ...overrides,
  };
}

export function output(absolutePath: string, content?: string) {
  return {
    path: absolutePath.slice(`${ROOT}/scad/`.length),
    absolutePath,
    rootFile: false,
    ...(content !== undefined ? { content } : {}),
  };
}

export function error(message: string, file: string, origin: "target" | "cli" | "validate" | "bootstrap" = "target", line = 3) {
  return { severity: "error" as const, code: "MB_TEST", message, source: { file, line, column: 2 }, origin };
}

/** Compiler whose results the test controls; resolves in call order unless held. */
export function fakeCompiler(result: (options: CompileOptions) => CompileReport = () => report()) {
  const calls: CompileOptions[] = [];
  const held: Array<() => void> = [];
  let holding = false;
  const compiler: Compiler & { calls: CompileOptions[]; hold(): void; release(): void } = {
    calls,
    compile: vi.fn(async (options: CompileOptions) => {
      calls.push(options);
      if (holding) {
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return result(options);
    }),
    dispose: vi.fn(),
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      held.splice(0).forEach((resolve) => resolve());
    },
  };
  return compiler;
}

export function blockInfo(overrides: Partial<BlockInfo> = {}): BlockInfo {
  return {
    uri: `file://${BLOCKS}/Brick.bml`,
    version: 1,
    status: "ok",
    fqn: "com.acme.examples.Brick",
    baseTypeChain: [
      "com.machineblocks.bml.core.CompositeBlock",
      "com.machineblocks.bml.core.Block",
      "org.blockml.bml.core.Block",
    ],
    contracts: [],
    abstract: false,
    ...overrides,
  };
}

export function blockModel(file: string, overrides: Partial<BlockModel> = {}, block: Record<string, unknown> = {}): BlockModel {
  const name = file.slice(file.lastIndexOf("/") + 1, -".bml".length);
  const info = blockInfo({ uri: `file://${file}`, fqn: `com.acme.examples.${name}` });
  return {
    uri: info.uri,
    version: 1,
    status: "ok",
    info,
    document: {
      kind: "block",
      source: { filePath: file, format: "xml" },
      block: { name, type: info.fqn, ...block },
    } as BlockModel["document"],
    diagnostics: [],
    ...overrides,
  };
}

export function fakeApi(info: (uri: string) => BlockInfo | undefined = () => blockInfo()) {
  const api: BlockmlExtensionApi & { providers: Map<string, unknown> } = {
    apiVersion: 1,
    providers: new Map(),
    getBlockInfo: vi.fn(async (uri) => info(uri.toString())),
    getBlockModel: vi.fn(async () => undefined),
    registerPreviewProvider: vi.fn((id: string, provider: unknown) => {
      api.providers.set(id, provider);
      return { dispose: () => api.providers.delete(id) };
    }),
    refreshPreviews: vi.fn(async () => undefined),
  };
  return api;
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}
