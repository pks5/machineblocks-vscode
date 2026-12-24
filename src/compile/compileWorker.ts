import { parentPort } from "node:worker_threads";
import type { CompileOptions, CompileReport } from "@machineblocks/cli";
import type { CompileRequestMessage, CompileResponseMessage } from "./types";

type CompileFunction = (options: CompileOptions) => Promise<CompileReport>;

/** Answers one request; compile never throws by contract, but loading the CLI can. */
export async function handleCompileRequest(
  request: CompileRequestMessage,
  loadCompile: () => Promise<CompileFunction>,
): Promise<CompileResponseMessage> {
  const start = performance.now();
  try {
    const compile = await loadCompile();
    const report = await compile(request.options);
    return { id: request.id, report, elapsedMs: performance.now() - start };
  } catch (error) {
    return { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
}

async function loadCli(): Promise<CompileFunction> {
  // @machineblocks/cli is ESM-only and stays outside the bundle.
  const cli = await import("@machineblocks/cli");
  return cli.compile;
}

if (parentPort) {
  const port = parentPort;
  port.on("message", (request: CompileRequestMessage) => {
    void handleCompileRequest(request, loadCli).then((response) => port.postMessage(response));
  });
}
