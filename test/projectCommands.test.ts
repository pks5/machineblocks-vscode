import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  INIT_COMMAND,
  UPDATE_COMMAND,
  ProjectCommands,
  askPackageFqn,
  isPackageFqn,
  pickProjectFolder,
} from "../src/projectCommands";
import { Uri, commands, mock, window } from "./mocks/vscode";

function services(runCli = vi.fn(async () => ({ code: 0, output: "ok\n" }))) {
  const log = vi.fn();
  const showOutput = vi.fn();
  const project = new ProjectCommands({
    extensionPath: "/ext",
    log,
    showOutput,
    runCli,
  });
  return { project, runCli, log, showOutput };
}

describe("isPackageFqn", () => {
  it("accepts a dotted package identifier and rejects a Library FQN", () => {
    expect(isPackageFqn("com.example.project")).toBe(true);
    expect(isPackageFqn("com.example.project.Library")).toBe(false);
    expect(isPackageFqn("example")).toBe(false);
    expect(isPackageFqn("")).toBe(false);
  });
});

describe("pickProjectFolder", () => {
  beforeEach(() => mock.reset());

  it("uses the only workspace folder", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    await expect(pickProjectFolder()).resolves.toBe("/ws/project");
  });

  it("asks when several workspace folders are open", async () => {
    mock.setWorkspaceFolders(["/ws/a", "/ws/b"]);
    window.showQuickPick.mockResolvedValueOnce({
      label: "b",
      folder: { uri: Uri.file("/ws/b"), name: "b", index: 1 },
    });
    await expect(pickProjectFolder()).resolves.toBe("/ws/b");
  });

  it("opens a folder dialog when no workspace is open", async () => {
    window.showOpenDialog.mockResolvedValueOnce([Uri.file("/picked")]);
    await expect(pickProjectFolder()).resolves.toBe("/picked");
  });

  it("returns undefined when the picker or dialog is cancelled", async () => {
    mock.setWorkspaceFolders(["/ws/a", "/ws/b"]);
    window.showQuickPick.mockResolvedValueOnce(undefined);
    await expect(pickProjectFolder()).resolves.toBeUndefined();

    mock.setWorkspaceFolders(undefined);
    window.showOpenDialog.mockResolvedValueOnce(undefined);
    await expect(pickProjectFolder()).resolves.toBeUndefined();
  });
});

describe("askPackageFqn", () => {
  beforeEach(() => mock.reset());

  it("returns a trimmed valid FQN", async () => {
    window.showInputBox.mockImplementationOnce(
      async (options?: {
        prompt?: string;
        placeHolder?: string;
        validateInput?: (value: string) => string | undefined;
      }) => {
        expect(options?.prompt).toContain("Reverse-domain package");
        expect(options?.prompt).toContain("com.acme.myproject");
        expect(options?.placeHolder).toBe("com.acme.myproject");
        expect(options?.validateInput?.("")).toBe(
          "Enter a reverse-domain package, for example com.acme.myproject.",
        );
        expect(options?.validateInput?.("nope")).toBe("Use a dotted package identifier, not a Library FQN.");
        expect(options?.validateInput?.("com.acme.myproject")).toBeUndefined();
        return "  com.acme.myproject  ";
      },
    );
    await expect(askPackageFqn()).resolves.toBe("com.acme.myproject");
  });

  it("returns undefined when the input is cancelled or invalid", async () => {
    window.showInputBox.mockResolvedValueOnce(undefined);
    await expect(askPackageFqn()).resolves.toBeUndefined();
    window.showInputBox.mockResolvedValueOnce("Library");
    await expect(askPackageFqn()).resolves.toBeUndefined();
  });
});

describe("ProjectCommands", () => {
  beforeEach(() => mock.reset());

  it("registers both Command Palette commands", () => {
    const { project } = services();
    const registered = project.register();
    expect([...commands.handlers.keys()]).toEqual([INIT_COMMAND, UPDATE_COMMAND]);
    registered.forEach((item) => item.dispose());
    expect(commands.handlers.size).toBe(0);
  });

  it("runs machineblocks init with the chosen folder and package FQN", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    window.showInputBox.mockResolvedValueOnce("com.acme.myproject");
    const { project, runCli, log, showOutput } = services();
    await project.initializeProject();
    expect(window.showInputBox).toHaveBeenCalled();
    expect(runCli).toHaveBeenCalledWith(["init", "com.acme.myproject"], "/ws/project");
    expect(showOutput).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("machineblocks init com.acme.myproject (/ws/project)");
    expect(window.showInformationMessage).toHaveBeenCalledWith("Initializing MachineBlocks project finished.");
  });

  it("asks for the reverse-domain package before the folder", async () => {
    mock.setWorkspaceFolders(["/ws/a", "/ws/b"]);
    const order: string[] = [];
    window.showInputBox.mockImplementationOnce(async () => {
      order.push("package");
      return "com.acme.myproject";
    });
    window.showQuickPick.mockImplementationOnce(async () => {
      order.push("folder");
      return {
        label: "b",
        folder: { uri: Uri.file("/ws/b"), name: "b", index: 1 },
      };
    });
    const { project, runCli } = services();
    await project.initializeProject();
    expect(order).toEqual(["package", "folder"]);
    expect(runCli).toHaveBeenCalledWith(["init", "com.acme.myproject"], "/ws/b");
  });

  it("runs machineblocks update in the chosen folder", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    const { project, runCli } = services();
    await project.updateProject();
    expect(runCli).toHaveBeenCalledWith(["update"], "/ws/project");
    expect(window.showInformationMessage).toHaveBeenCalledWith("Updating MachineBlocks project finished.");
  });

  it("does nothing when the folder or the package FQN is cancelled", async () => {
    mock.setWorkspaceFolders(["/ws/a", "/ws/b"]);
    window.showInputBox.mockResolvedValueOnce(undefined);
    window.showQuickPick.mockResolvedValue(undefined);
    const { project, runCli } = services();
    await project.initializeProject();
    expect(window.showQuickPick).not.toHaveBeenCalled();
    await project.updateProject();
    expect(runCli).not.toHaveBeenCalled();

    mock.setWorkspaceFolders(["/ws/a", "/ws/b"]);
    window.showInputBox.mockResolvedValueOnce("com.acme.myproject");
    window.showQuickPick.mockResolvedValueOnce(undefined);
    await project.initializeProject();
    expect(runCli).not.toHaveBeenCalled();
  });

  it("shows the last CLI line when the command fails", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    const { project } = services(vi.fn(async () => ({ code: 2, output: "Not a BlockML project.\n" })));
    await project.updateProject();
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "Updating MachineBlocks project failed: Not a BlockML project.",
    );
  });

  it("shows a generic error when the CLI fails without output", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    const { project } = services(vi.fn(async () => ({ code: 1, output: "" })));
    await project.updateProject();
    expect(window.showErrorMessage).toHaveBeenCalledWith("Updating MachineBlocks project failed.");
  });

  it("reports a spawn failure", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    const { project, log } = services(vi.fn(async () => Promise.reject(new Error("spawn failed"))));
    await project.updateProject();
    expect(log).toHaveBeenCalledWith("spawn failed");
    expect(window.showErrorMessage).toHaveBeenCalledWith("Updating MachineBlocks project failed: spawn failed");
  });

  it("refuses a second command while one is running", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    let release: (() => void) | undefined;
    const runCli = vi.fn(
      () =>
        new Promise<{ code: number; output: string }>((resolve) => {
          release = () => resolve({ code: 0, output: "" });
        }),
    );
    const { project } = services(runCli);
    const first = project.updateProject();
    await vi.waitFor(() => expect(runCli).toHaveBeenCalledTimes(1));
    await project.updateProject();
    expect(window.showWarningMessage).toHaveBeenCalledWith("A MachineBlocks init or update is already running.");
    expect(runCli).toHaveBeenCalledTimes(1);
    release!();
    await first;
  });

  it("runs the shipped CLI when no runner is injected", async () => {
    const extensionPath = await mkdtemp(join(tmpdir(), "mb-ext-cli-"));
    const projectPath = await mkdtemp(join(tmpdir(), "mb-project-"));
    try {
      const cliDir = join(extensionPath, "node_modules", "@machineblocks", "cli", "dist");
      await mkdir(cliDir, { recursive: true });
      await writeFile(join(cliDir, "cli.js"), "console.log(process.argv.slice(2).join(' '));\n");
      mock.setWorkspaceFolders([projectPath]);
      const log = vi.fn();
      const project = new ProjectCommands({
        extensionPath,
        log,
        showOutput: vi.fn(),
      });
      await project.updateProject();
      expect(log).toHaveBeenCalledWith("update");
      expect(window.showInformationMessage).toHaveBeenCalledWith("Updating MachineBlocks project finished.");
    } finally {
      await rm(extensionPath, { recursive: true, force: true });
      await rm(projectPath, { recursive: true, force: true });
    }
  });

  it("reports a non-Error spawn failure", async () => {
    mock.setWorkspaceFolders(["/ws/project"]);
    const { project } = services(vi.fn(async () => Promise.reject("boom")));
    await project.updateProject();
    expect(window.showErrorMessage).toHaveBeenCalledWith("Updating MachineBlocks project failed: boom");
  });
});
