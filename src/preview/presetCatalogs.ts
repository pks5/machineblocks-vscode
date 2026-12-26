import { Uri } from "vscode";
import type { BlockmlExtensionApi } from "../blockmlApi";
import type { PresetCatalog } from "../shared/customizer";

export const BLOCK_PRESETS_TYPE = "com.machineblocks.bml.core.BlockPresets";
/** Aggregation of BlockPresets that holds the preset entries. */
export const PRESETS_AGGREGATION = "presets";

/** BlockPresets(T) catalogs with T exactly blockFqn, in project and packages, with resolved presets. */
export async function findPresetCatalogs(
  api: Pick<BlockmlExtensionApi, "findTypes" | "getBlockModel">,
  blockFqn: string,
): Promise<PresetCatalog[]> {
  const hits = (await api.findTypes?.({ baseType: BLOCK_PRESETS_TYPE, typeArgument: blockFqn })) ?? [];
  const catalogs = await Promise.all(
    hits.map(async (hit): Promise<PresetCatalog> => {
      const model = await api.getBlockModel(Uri.parse(hit.uri), { includeResolvedPresets: true });
      return { fqn: hit.fqn, uri: hit.uri, presets: model?.resolvedPresets?.[PRESETS_AGGREGATION] ?? [] };
    }),
  );
  return catalogs.sort((a, b) => a.fqn.localeCompare(b.fqn));
}
