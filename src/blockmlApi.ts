// Types of the BlockML extension API (extension id blockml.blockml), apiVersion 1.
// Copied from blockml-vscode/src/api.ts (1.0.4 with findTypes and resolved presets); that package publishes no typings.
// Types only: this file must not contain runtime code.
import type { CancellationToken, Disposable, Uri } from "vscode";
import type { BomDocument, MemberDefinition, SourceLocation } from "@blockml/bom";
import type { FindTypesHit, FindTypesParams, ResolvedPreset, TypeDescription } from "@blockml/lsp";

export type { FindTypesHit, FindTypesParams, ResolvedPreset };

export type SupportedApiVersion = 1;

export type BlockStatus = "ok" | "parseError" | "notABlock";

/** Result of the blockml/blockInfo language server request. */
export interface BlockInfo {
  uri: string;
  version: number | null;
  status: BlockStatus;
  fqn?: string;
  /** Nearest base type first, without the Block itself. */
  baseTypeChain: string[];
  /** Declared contracts of the Block and its ancestors. */
  contracts: string[];
  abstract: boolean;
  unresolvedBaseTypes?: string[];
}

export interface BlockDiagnostic {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  severity?: number;
  code?: string | number;
  source?: string;
  message: string;
}

/** Result of the blockml/blockModel language server request. */
export interface BlockModel {
  uri: string;
  version: number | null;
  status: BlockStatus;
  info: BlockInfo;
  document?: BomDocument;
  effectiveMembers?: MemberDefinition[];
  /** Definitions of the types the effective properties use; only with includeTypeDescriptions. */
  typeDescriptions?: Record<string, TypeDescription>;
  unresolvedTypes?: string[];
  typeDescriptionsTruncated?: boolean;
  /** Merged preset values per aggregation; only with includeResolvedPresets. */
  resolvedPresets?: Record<string, ResolvedPreset[]>;
  diagnostics: BlockDiagnostic[];
}

export interface BlockModelOptions {
  /** Also return typeDescriptions (blockModel capability 2). */
  includeTypeDescriptions?: boolean;
  /** Also return resolvedPresets (blockModel capability 3). */
  includeResolvedPresets?: boolean;
}

/** Host side of a preview. */
export interface PreviewHandle {
  readonly uri: Uri;
  readonly rendererId: string;
  postMessage(message: unknown): Thenable<boolean>;
  /** Calls prepare again and sends the result to the webview. */
  refresh(): Promise<void>;
  /** URL of a file in the add-on root or in the provider's localResourceRoots. Absent before 1.0.5. */
  asWebviewUri?(uri: Uri): Uri;
}

/** Optional extension-host part of a renderer. */
export interface PreviewHostProvider {
  /** Result is passed to the webview renderer as data.prepared. Hosts before 1.0.5 pass no preview. */
  prepare?(model: BlockModel, token: CancellationToken, preview?: PreviewHandle): unknown | Thenable<unknown>;
  /** Further directories the page may load from; read on every refresh (1.0.5). */
  localResourceRoots?(): readonly Uri[];
  onDidReceiveMessage?(message: unknown, preview: PreviewHandle): void;
  /** Called when the user runs one of the renderer's declared actions. */
  onDidRunAction?(actionId: string, preview: PreviewHandle): void | Thenable<void>;
}

/** Returned from activate() of the BlockML extension (id blockml.blockml). */
export interface BlockmlExtensionApi {
  readonly apiVersion: number;
  getBlockInfo(uri: Uri): Promise<BlockInfo | undefined>;
  getBlockModel(uri: Uri, options?: BlockModelOptions): Promise<BlockModel | undefined>;
  /** Concrete types whose baseType chain contains baseType (findTypes capability 1). Absent before 1.0.4. */
  findTypes?(params: FindTypesParams): Promise<FindTypesHit[] | undefined>;
  registerPreviewProvider(rendererId: string, provider: PreviewHostProvider): Disposable;
  /** Refreshes the previews of one BML file, or all previews without an argument. */
  refreshPreviews(uri?: Uri): Promise<void>;
}

export interface SaveFileOptions {
  /** File name proposed in the save dialog, placed next to the previewed file. */
  suggestedName: string;
  data: Uint8Array | ArrayBuffer | string;
  /** Dialog filters, for example { "STL": ["stl"] }. */
  filters?: Record<string, string[]>;
}

/** Payload handed to the webview renderer's render(). */
export interface PreviewData extends BlockModel {
  prepared?: unknown;
}

/** Webview-side context passed to render(). */
export interface PreviewRenderContext {
  revealSource(location?: SourceLocation): void;
  getState<T = unknown>(): T | undefined;
  setState(state: unknown): void;
  postMessage(message: unknown): void;
  onMessage(handler: (message: unknown) => void): void;
  /** Called with the action id when the user runs one of the renderer's declared actions. */
  onAction(handler: (actionId: string) => void): void;
  /** Shows a save dialog and writes the data. Resolves to the saved URI, or undefined. */
  saveFile(options: SaveFileOptions): Promise<string | undefined>;
}

/** Webview-side renderer registered with blockml.preview.registerRenderer(id, renderer). */
export interface PreviewRenderer<TElement = unknown> {
  render(
    container: TElement,
    data: PreviewData,
    context: PreviewRenderContext,
  ): void | Promise<void>;
  dispose?(): void;
}
