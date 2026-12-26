import { describe, expect, it, vi } from "vitest";
import type { BlockModel } from "../src/blockmlApi";
import { BLOCK_PRESETS_TYPE, findPresetCatalogs } from "../src/preview/presetCatalogs";
import { blockModel } from "./helpers";

describe("findPresetCatalogs", () => {
  it("finds catalogs of exactly the block and loads their resolved presets, sorted by FQN", async () => {
    const presets = [{ id: "b1", name: "Brick 1x1", values: { size: { x: 1, y: 1, z: 3 } } }];
    const findTypes = vi.fn(async () => [
      { fqn: "z.pkg.BrickPresets", uri: "file:///node_modules/z/BrickPresets.bml" },
      { fqn: "a.project.BrickPresets", uri: "file:///ws/BrickPresets.bml" },
    ]);
    const getBlockModel = vi.fn(async (uri: { toString(): string }): Promise<BlockModel> =>
      blockModel("/ws/BrickPresets.bml", uri.toString().includes("/ws/") ? { resolvedPresets: { presets } } : {}),
    );
    const catalogs = await findPresetCatalogs({ findTypes, getBlockModel: getBlockModel as never }, "a.Brick");
    expect(findTypes).toHaveBeenCalledWith({ baseType: BLOCK_PRESETS_TYPE, typeArgument: "a.Brick" });
    expect(getBlockModel).toHaveBeenCalledWith(expect.anything(), { includeResolvedPresets: true });
    expect(catalogs).toEqual([
      { fqn: "a.project.BrickPresets", uri: "file:///ws/BrickPresets.bml", presets },
      { fqn: "z.pkg.BrickPresets", uri: "file:///node_modules/z/BrickPresets.bml", presets: [] },
    ]);
  });

  it("finds nothing when the BlockML extension cannot search types", async () => {
    const getBlockModel = vi.fn();
    expect(await findPresetCatalogs({ getBlockModel }, "a.Brick")).toEqual([]);
    expect(await findPresetCatalogs({ findTypes: async () => undefined, getBlockModel }, "a.Brick")).toEqual([]);
    expect(getBlockModel).not.toHaveBeenCalled();
  });
});
