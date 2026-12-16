// M1, the decimal shift on the sats ruler band (DESIGN.md section 7 and section 11): plays once per browser session,
// when the band first enters view.

export const M1_KEY = "hero-denom";

/** True when M1 has not played yet this session. Reads only; the play itself records it (firstThisSession). */
export function m1Pending(): boolean {
  try {
    return !window.sessionStorage.getItem(`motion:${M1_KEY}`);
  } catch {
    return false;
  }
}

/**
 * Where the decimal point sits, in digit cells from the readout's left edge, when it follows digit k (k = 1..9) of
 * "100,000,000". The two comma cells (after digits 3 and 6) take a whole cell; elsewhere the point sits on the
 * boundary between two digit cells. The point is one cell wide, so its left edge is half a cell before the spot.
 */
export function pointCells(digits: number, groupAfter: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k <= digits; k++) {
    const commasBefore = groupAfter.filter((g) => g < k).length;
    out.push(groupAfter.includes(k) ? k + commasBefore : k + commasBefore - 0.5);
  }
  return out;
}
