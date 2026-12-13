// Re-measure scheduling for the Leaflet map adapter: the timed
// invalidateSize paths behind StationMap, concentrated so mount and
// panel-switch callers share one cancel discipline. The ResizeObserver
// path stays direct at its call site (continuous, no timer to own).

export const MOUNT_SETTLE_MS = 340; // Route-stage fade finishes ~280-340ms.
export const VIEWMODE_SETTLE_MS = 320; // Mobile panel switch settle.

export function scheduleSettledInvalidate(map, delayMs) {
  const timer = setTimeout(() => map?.invalidateSize(), delayMs);
  return () => clearTimeout(timer);
}

export function scheduleFramedSettledInvalidate(map, delayMs) {
  let timer = null;
  const frame = requestAnimationFrame(() => {
    map?.invalidateSize();
    timer = setTimeout(() => map?.invalidateSize(), delayMs);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== null) clearTimeout(timer);
  };
}
