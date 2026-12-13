// Auth success pixel-wipe math, extracted from AuthModal: pure functions
// over (rows, cols), testable without the form.
//
// 20-column pixel grid sweeping bottom-to-top as ONE horizontal front.
// Row count is derived from the measured card aspect ratio at success time
// (17-22 rows, ~square cells). Delay depends on the row only:
//   delay = ((rows - 1 - row) / rows) * WIPE_SWEEP_MS   (bottom row first)
// plus a small hash jitter (0..WIPE_JITTER_MS, never column-correlated), so
// pixels pop in a random ragged order while the front clearly rises.
export const PIXELS_COLS = 20;
export const WIPE_SWEEP_MS = 420;
export const WIPE_JITTER_MS = 36;

export function pixelHash(row, col) {
  let h = (row * 374761393 + col * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function buildPixelDelays(rows) {
  return Array.from({ length: PIXELS_COLS * rows }, (_, index) => {
    const row = Math.floor(index / PIXELS_COLS);
    const col = index % PIXELS_COLS;
    return ((rows - 1 - row) / rows) * WIPE_SWEEP_MS + pixelHash(row, col) * WIPE_JITTER_MS;
  });
}
