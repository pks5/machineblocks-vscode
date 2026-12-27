import { posix } from "node:path";
import { vi } from "vitest";

type Listener<T> = (event: T) => unknown;

export class Disposable {
  static from(...items: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => items.forEach((item) => item.dispose()));
  }
  constructor(private readonly callOnDispose: () => unknown) {}
  dispose(): void {
    this.callOnDispose();
  }
}

export class EventEmitter<T> {
  private listeners = new Set<Listener<T>>();
  readonly event = (listener: Listener<T>): Disposable => {
    this.listeners.add(listener);
    return new Disposable(() => this.listeners.delete(listener));
  };
  fire(event: T): void {
    [...this.listeners].forEach((listener) => listener(event));
  }
  dispose(): void {
    this.listeners.clear();
  }
}

export class Uri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}
  static file(fsPath: string): Uri {
    return new Uri("file", fsPath);
  }
  static parse(value: string): Uri {
    const match = /^([a-z][\w+.-]*):(\/\/)?(.*)$/i.exec(value);
    if (!match) {
      return new Uri("file", value);
    }
    const [, scheme, , rest] = match;
    return new Uri(scheme!, scheme === "file" ? decodeURIComponent(rest!) : rest!);
  }
  static joinPath(base: Uri, ...segments: string[]): Uri {
    return new Uri(base.scheme, posix.join(base.path, ...segments));
  }
  get fsPath(): string {
    return this.path;
  }
  toString(): string {
    return `${this.scheme}://${this.path}`;
  }
}

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}

  get start() {
    return { line: this.startLine, character: this.startCharacter };
  }

  get end() {
    return { line: this.endLine, character: this.endCharacter };
  }
}

export enum DiagnosticSeverity {
  Error = 0,
  Warning = 1,
  Information = 2,
  Hint = 3,
}

export class Diagnostic {
  source?: string;
  code?: string | number;
  constructor(
    readonly range: Range,
    readonly message: string,
    readonly severity: DiagnosticSeverity = DiagnosticSeverity.Error,
  ) {}
}

export class FileSystemError extends Error {
  static FileNotFound(uri?: Uri): FileSystemError {
    return new FileSystemError(`File not found: ${uri?.fsPath ?? ""}`, "FileNotFound");
  }
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export enum FileType {
  Unknown = 0,
  File = 1,
  Directory = 2,
}

export class CancellationTokenSource {
  readonly token = { isCancellationRequested: false };
  cancel(): void {
    this.token.isCancellationRequested = true;
  }
  dispose(): void {}
}

export interface MockTextDocument {
  uri: Uri;
  languageId: string;
  version: number;
}

export function createTextDocument(uri: Uri, languageId = "bml"): MockTextDocument {
  return { uri, languageId, version: 1 };
}

export class MockDiagnosticCollection {
  readonly entries = new Map<string, Diagnostic[]>();
  constructor(readonly name: string) {}
  set(uri: Uri, diagnostics: Diagnostic[]): void {
    this.entries.set(uri.fsPath, diagnostics);
  }
  delete(uri: Uri): void {
    this.entries.delete(uri.fsPath);
  }
  get(uri: Uri): Diagnostic[] | undefined {
    return this.entries.get(uri.fsPath);
  }
  dispose = vi.fn();
}

/** In-memory files for workspace.fs, keyed by fsPath. */
export const files = new Map<string, Uint8Array>();

const configuration = new Map<string, unknown>();
const documentSaved = new EventEmitter<MockTextDocument>();
const configurationChanged = new EventEmitter<{ affectsConfiguration(section: string): boolean }>();

export interface MockWorkspaceFolder {
  uri: Uri;
  name: string;
  index: number;
}

export const workspace = {
  workspaceFolders: undefined as MockWorkspaceFolder[] | undefined,
  getConfiguration: (section: string) => ({
    get: <T>(key: string, fallback: T): T => {
      const fullKey = `${section}.${key}`;
      return configuration.has(fullKey) ? (configuration.get(fullKey) as T) : fallback;
    },
  }),
  onDidSaveTextDocument: documentSaved.event,
  onDidChangeConfiguration: configurationChanged.event,
  fs: {
    readFile: vi.fn(async (uri: Uri) => {
      const content = files.get(uri.fsPath);
      if (!content) {
        throw FileSystemError.FileNotFound(uri);
      }
      return content;
    }),
    writeFile: vi.fn(async (uri: Uri, content: Uint8Array) => {
      files.set(uri.fsPath, content.constructor === Uint8Array ? content : new Uint8Array(content));
    }),
    createDirectory: vi.fn(async () => undefined),
    stat: vi.fn(async (uri: Uri) => {
      if (!files.has(uri.fsPath)) {
        throw FileSystemError.FileNotFound(uri);
      }
      return { type: 1, size: files.get(uri.fsPath)!.byteLength };
    }),
    readDirectory: vi.fn(async (uri: Uri) => {
      const prefix = `${uri.fsPath}/`;
      const entries = new Map<string, FileType>();
      for (const file of files.keys()) {
        if (file.startsWith(prefix)) {
          const [name, ...rest] = file.slice(prefix.length).split("/");
          entries.set(name!, rest.length > 0 ? FileType.Directory : FileType.File);
        }
      }
      if (entries.size === 0) {
        throw FileSystemError.FileNotFound(uri);
      }
      return [...entries];
    }),
  },
};

export const outputLines: string[] = [];

export enum ProgressLocation {
  SourceControl = 1,
  Window = 10,
  Notification = 15,
}

export const window = {
  showErrorMessage: vi.fn(async () => undefined),
  showInformationMessage: vi.fn(async () => undefined),
  showWarningMessage: vi.fn(async () => undefined),
  showInputBox: vi.fn(async () => undefined as string | undefined),
  showQuickPick: vi.fn(async () => undefined as unknown),
  showOpenDialog: vi.fn(async () => undefined as Uri[] | undefined),
  withProgress: vi.fn(async (_options: unknown, task: () => Promise<unknown>) => task()),
  createOutputChannel: vi.fn((_name: string) => ({
    appendLine: (line: string) => outputLines.push(line),
    show: vi.fn(),
    dispose: vi.fn(),
  })),
};

export const commands = {
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  registerCommand: vi.fn((id: string, handler: (...args: unknown[]) => unknown) => {
    commands.handlers.set(id, handler);
    return new Disposable(() => commands.handlers.delete(id));
  }),
};

export const languages = {
  collections: [] as MockDiagnosticCollection[],
  createDiagnosticCollection: vi.fn((name: string) => {
    const collection = new MockDiagnosticCollection(name);
    languages.collections.push(collection);
    return collection;
  }),
};

export const extensions = {
  registry: new Map<string, unknown>(),
  getExtension: vi.fn((id: string) => extensions.registry.get(id)),
};

/** Test-only controls for the mock. */
export const mock = {
  setConfiguration(key: string, value: unknown): void {
    configuration.set(key, value);
  },
  writeFile(path: string, content: string | Uint8Array): void {
    files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content);
  },
  save(document: MockTextDocument): void {
    documentSaved.fire(document);
  },
  changeConfiguration(section: string): void {
    configurationChanged.fire({
      affectsConfiguration: (candidate: string) => candidate === section || section.startsWith(`${candidate}.`),
    });
  },
  setWorkspaceFolders(paths: string[] | undefined): void {
    workspace.workspaceFolders = paths?.map((fsPath, index) => ({
      uri: Uri.file(fsPath),
      name: fsPath.split("/").at(-1) ?? fsPath,
      index,
    }));
  },
  reset(): void {
    configuration.clear();
    files.clear();
    outputLines.length = 0;
    languages.collections.length = 0;
    extensions.registry.clear();
    commands.handlers.clear();
    workspace.workspaceFolders = undefined;
  },
};
