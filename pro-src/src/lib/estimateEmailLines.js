// Estimate emails list each price on the HTML card. Do not reprint them in
// the greeting — that is what made estimate 201987 show the same breakdown twice.

export const ESTIMATE_SEPARATE_NOTE =
  "Each item is priced separately — not one combined job. Some items may be optional. Accept only the ones you want.";

/** Kept for callers. Always empty so the compose sheet stays a greeting. */
export function estimateEmailLineBlock() {
  return "";
}

export function pricedDocLines() {
  return [];
}
