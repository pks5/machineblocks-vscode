import { readFile } from "node:fs/promises";
import * as path from "node:path";

/** Nearest directory at or above the file's directory whose package.json declares blockml.library. */
export async function findProjectRoot(filePath: string): Promise<string | undefined> {
  let directory = path.dirname(path.resolve(filePath));
  for (;;) {
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
      if (typeof manifest?.blockml?.library === "string") {
        return directory;
      }
    } catch {
      // No or unreadable package.json: keep walking up.
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}
