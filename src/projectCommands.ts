import { ProgressLocation, commands, window, workspace, type Disposable } from "vscode";
import { lastOutputLine, machineblocksCliJs, runMachineblocksCli, type CliResult } from "./cli/runCli";

/** com.machineblocks.vscode.ProjectCommands initCommand and updateCommand */
export const INIT_COMMAND = "machineblocks.init";
export const UPDATE_COMMAND = "machineblocks.update";

const PACKAGE_FQN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export type RunCli = (args: readonly string[], cwd: string) => Promise<CliResult>;

export interface ProjectCommandServices {
  extensionPath: string;
  log: (line: string) => void;
  showOutput: () => void;
  runCli?: RunCli;
}

export function isPackageFqn(value: string): boolean {
  return PACKAGE_FQN.test(value) && !value.endsWith(".Library");
}

export async function pickProjectFolder(): Promise<string | undefined> {
  const folders = workspace.workspaceFolders ?? [];
  if (folders.length === 1) {
    return folders[0]!.uri.fsPath;
  }
  if (folders.length > 1) {
    const picked = await window.showQuickPick(
      folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
      { placeHolder: "Folder for the MachineBlocks command" },
    );
    return picked?.folder.uri.fsPath;
  }
  const chosen = await window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Select Folder",
  });
  return chosen?.[0]?.fsPath;
}

export async function askPackageFqn(): Promise<string | undefined> {
  const value = await window.showInputBox({
    title: "Initialize MachineBlocks Project",
    prompt:
      "Reverse-domain package of this project, for example com.acme.myproject. It becomes the namespace of the project's Blocks. Use a dotted identifier, not a Library name.",
    placeHolder: "com.acme.myproject",
    validateInput: (input) => {
      const trimmed = input.trim();
      if (trimmed.length === 0) {
        return "Enter a reverse-domain package, for example com.acme.myproject.";
      }
      if (!isPackageFqn(trimmed)) {
        return "Use a dotted package identifier, not a Library FQN.";
      }
      return undefined;
    },
  });
  const trimmed = value?.trim();
  return trimmed && isPackageFqn(trimmed) ? trimmed : undefined;
}

export class ProjectCommands {
  private running = false;

  constructor(private readonly services: ProjectCommandServices) {}

  register(): Disposable[] {
    return [
      commands.registerCommand(INIT_COMMAND, () => this.initializeProject()),
      commands.registerCommand(UPDATE_COMMAND, () => this.updateProject()),
    ];
  }

  async initializeProject(): Promise<void> {
    const packageFqn = await askPackageFqn();
    if (!packageFqn) {
      return;
    }
    const folder = await pickProjectFolder();
    if (!folder) {
      return;
    }
    await this.run(["init", packageFqn], folder, "Initializing MachineBlocks project");
  }

  async updateProject(): Promise<void> {
    const folder = await pickProjectFolder();
    if (!folder) {
      return;
    }
    await this.run(["update"], folder, "Updating MachineBlocks project");
  }

  private async run(args: readonly string[], cwd: string, title: string): Promise<void> {
    if (this.running) {
      void window.showWarningMessage("A MachineBlocks init or update is already running.");
      return;
    }
    this.running = true;
    this.services.showOutput();
    this.services.log(`machineblocks ${args.join(" ")} (${cwd})`);
    try {
      const result = await window.withProgress(
        { location: ProgressLocation.Notification, title, cancellable: false },
        () => this.invoke(args, cwd),
      );
      if (result.code === 0) {
        void window.showInformationMessage(`${title} finished.`);
        return;
      }
      const detail = lastOutputLine(result.output);
      void window.showErrorMessage(detail ? `${title} failed: ${detail}` : `${title} failed.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.services.log(message);
      void window.showErrorMessage(`${title} failed: ${message}`);
    } finally {
      this.running = false;
    }
  }

  private invoke(args: readonly string[], cwd: string): Promise<CliResult> {
    if (this.services.runCli) {
      return this.services.runCli(args, cwd);
    }
    return runMachineblocksCli(machineblocksCliJs(this.services.extensionPath), args, cwd, this.services.log);
  }
}
