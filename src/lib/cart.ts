import type { MatchedItem } from "./api";

/** A matched item in the cart, with an optional episode selection.
 *  `selectedEpisodes` = relative paths of chosen episodes; null = all. */
export type CartItem = MatchedItem & { selectedEpisodes: string[] | null };

export interface EffectiveStats {
  videos: number;
  bytes: number;
  price: number;
}

/** Videos/size/price an item actually contributes, honouring the selection. */
export function effectiveStats(item: CartItem): EffectiveStats {
  if (item.kind !== "series" || item.selectedEpisodes == null) {
    return { videos: item.videoCount, bytes: item.sizeBytes, price: item.price };
  }
  const sel = new Set(item.selectedEpisodes);
  const chosen = item.episodes.filter((e) => sel.has(e.relPath));
  const perEpisode = item.videoCount > 0 ? item.price / item.videoCount : 0;
  return {
    videos: chosen.length,
    bytes: chosen.reduce((s, e) => s + e.sizeBytes, 0),
    price: Math.round(perEpisode * chosen.length),
  };
}
