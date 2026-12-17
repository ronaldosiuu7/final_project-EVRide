// Pixel-wipe delays for AuthModal: bottom-to-top front + per-pixel
// hash jitter (pure functions over (rows, cols), testable without the form).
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
