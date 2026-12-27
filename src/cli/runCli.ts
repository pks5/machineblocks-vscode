import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";

/** com.machineblocks.vscode.ProjectCommands cliPackage and cliBin */
export const CLI_PACKAGE = "@machineblocks/cli";
export const CLI_BIN = "dist/cli.js";

export interface CliResult {
  code: number;
  output: string;
}

export type SpawnCli = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => ChildProcess;

export function machineblocksCliJs(extensionPath: string): string {
  return path.join(extensionPath, "node_modules", CLI_PACKAGE, CLI_BIN);
}

function defaultSpawn(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcess {
  return spawn(command, [...args], { cwd: options.cwd, env: options.env });
}

/** Runs the shipped machineblocks CLI in cwd and collects its printed lines. */
export function runMachineblocksCli(
  cliJs: string,
  args: readonly string[],
  cwd: string,
  log: (line: string) => void,
  spawnCli: SpawnCli = defaultSpawn,
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawnCli(process.execPath, [cliJs, ...args], {
      cwd,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    let output = "";
    const take = (chunk: Buffer | string) => {
      const text = chunk.toString();
      output += text;
      for (const line of text.split(/\r?\n/)) {
        if (line.length > 0) {
          log(line);
        }
      }
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

/** Last non-empty printed line, for the error message. */
export function lastOutputLine(output: string): string | undefined {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.at(-1);
}
