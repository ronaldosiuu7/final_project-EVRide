import { useCallback, useEffect, useRef, useState } from 'react';

function normalize(payload) {
  if (payload && typeof payload === 'object' && 'data' in payload && 'meta' in payload) {
    return { data: payload.data, meta: payload.meta };
  }
  return { data: payload, meta: undefined };
}

// ownerKey (optional): identity that retained data belongs to, e.g. the
// signed-in user id. While it is unchanged, previous data/meta are kept
// across loading, error and disabled transitions (stale-while-revalidate).
// When it changes, retained data/meta are dropped synchronously during
// render (before any paint) and a fresh run starts, so one owner's data
// can never render for the next. Omitting it (undefined) preserves the
// legacy behavior exactly: nothing is ever cleared for identity reasons.
// Ids are compared as strings so 1 and '1' are the same owner.
function normalizeOwnerKey(ownerKey) {
  if (ownerKey === undefined) return undefined;
  return ownerKey == null ? null : String(ownerKey);
}

export function useAsync(loader, deps = [], { enabled = true, ownerKey } = {}) {
  const [state, setState] = useState(() => ({
    loading: enabled,
    data: null,
    error: null,
    meta: undefined,
  }));

  const normalizedOwnerKey = normalizeOwnerKey(ownerKey);
  const [trackedOwnerKey, setTrackedOwnerKey] = useState(normalizedOwnerKey);
  const ownerKeyRef = useRef(normalizedOwnerKey);
  if (trackedOwnerKey !== normalizedOwnerKey) {
    // Owner changed: clear retained state now, not in an effect, so the
    // previous owner's data never paints for the new owner. The ref is
    // updated here too so a still-in-flight run from the old owner is
    // dropped by the owner guard in startRun even if it settles before
    // the cleanup effect below gets to abort it.
    ownerKeyRef.current = normalizedOwnerKey;
    setTrackedOwnerKey(normalizedOwnerKey);
    setState({ loading: enabled, data: null, error: null, meta: undefined });
  }

  const loaderRef = useRef(loader);
  const enabledRef = useRef(enabled);
  const controllerRef = useRef(null);
  const seqRef = useRef(0);
  const pendingRef = useRef(null);

  useEffect(() => { loaderRef.current = loader; });
  useEffect(() => { enabledRef.current = enabled; });

  const settlePending = useCallback(() => {
    if (pendingRef.current) {
      const resolve = pendingRef.current;
      pendingRef.current = null;
      resolve();
    }
  }, []);

  const abortCurrent = useCallback(() => {
    seqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    settlePending();
  }, [settlePending]);

  const startRun = useCallback(() => {
    if (!enabledRef.current) return Promise.resolve();
    abortCurrent();
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = seqRef.current;
    const runOwnerKey = ownerKeyRef.current;
    let resolveRun;
    const runPromise = new Promise((resolve) => { resolveRun = resolve; });
    pendingRef.current = resolveRun;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    (async () => loaderRef.current({ signal: controller.signal }))()
      .then((payload) => {
        if (seqRef.current !== seq || ownerKeyRef.current !== runOwnerKey) return;
        const { data, meta } = normalize(payload);
        setState({ loading: false, data, error: null, meta });
        if (pendingRef.current === resolveRun) {
          pendingRef.current = null;
          resolveRun();
        }
      })
      .catch((error) => {
        if (seqRef.current !== seq || ownerKeyRef.current !== runOwnerKey) return;
        setState((prev) => ({ ...prev, loading: false, error }));
        if (pendingRef.current === resolveRun) {
          pendingRef.current = null;
          resolveRun();
        }
      });
    return runPromise;
  }, [abortCurrent]);

  useEffect(() => {
    if (!enabled) {
      abortCurrent();
      setState((prev) => (prev.loading || prev.error ? { ...prev, loading: false, error: null } : prev));
      return undefined;
    }
    startRun();
    return () => { abortCurrent(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, normalizedOwnerKey]);

  return { ...state, reload: startRun };
}
