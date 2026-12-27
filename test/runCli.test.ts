import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { lastOutputLine, machineblocksCliJs, runMachineblocksCli, type SpawnCli } from "../src/cli/runCli";

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
}

describe("runMachineblocksCli", () => {
  it("resolves the shipped CLI binary under the extension path", () => {
    expect(machineblocksCliJs("/ext")).toBe("/ext/node_modules/@machineblocks/cli/dist/cli.js");
  });

  it("runs the CLI with ELECTRON_RUN_AS_NODE and logs printed lines", async () => {
    const child = new FakeChild();
    const spawnCli = vi.fn<SpawnCli>(() => child as never);
    const log = vi.fn();
    const pending = runMachineblocksCli("/ext/cli.js", ["update"], "/project", log, spawnCli);

    expect(spawnCli).toHaveBeenCalledWith(process.execPath, ["/ext/cli.js", "update"], {
      cwd: "/project",
      env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: "1" }),
    });

    child.stdout.emit("data", "Updated package.json\n");
    child.stderr.emit("data", "npm warn\n\n");
    child.emit("close", 0);

    await expect(pending).resolves.toEqual({
      code: 0,
      output: "Updated package.json\nnpm warn\n\n",
    });
    expect(log.mock.calls.map((call) => call[0])).toEqual(["Updated package.json", "npm warn"]);
  });

  it("uses exit code 1 when the process closes without a code", async () => {
    const child = new FakeChild();
    const pending = runMachineblocksCli("/ext/cli.js", ["init", "com.example"], "/project", () => {}, () => child as never);
    child.emit("close", null);
    await expect(pending).resolves.toEqual({ code: 1, output: "" });
  });

  it("rejects when the process cannot start", async () => {
    const child = new FakeChild();
    const pending = runMachineblocksCli("/ext/cli.js", ["update"], "/project", () => {}, () => child as never);
    child.emit("error", new Error("spawn failed"));
    await expect(pending).rejects.toThrow("spawn failed");
  });

  it("spawns the host executable when no spawn function is given", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mb-cli-"));
    try {
      const cliJs = join(directory, "cli.js");
      await writeFile(cliJs, "console.log(process.argv.slice(2).join(' '));\n");
      const log = vi.fn();
      await expect(runMachineblocksCli(cliJs, ["update"], directory, log)).resolves.toMatchObject({ code: 0 });
      expect(log).toHaveBeenCalledWith("update");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("lastOutputLine", () => {
  it("returns the last non-empty trimmed line", () => {
    expect(lastOutputLine("one\n\n  two  \n")).toBe("two");
    expect(lastOutputLine("\n")).toBeUndefined();
  });
});
