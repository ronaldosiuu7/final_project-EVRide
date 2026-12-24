import { useCallback, useEffect, useRef, useState } from 'react';

function normalize(payload) {
  if (payload && typeof payload === 'object' && 'data' in payload && 'meta' in payload) {
    return { data: payload.data, meta: payload.meta };
  }
  return { data: payload, meta: undefined };
}

// Ownership (which account retained data belongs to) is deliberately NOT
// a useAsync concern: it lives at the layers that know the owner —
// customerResources masks retained data until the new owner's entry
// settles, and cross-account subtrees key by user id so they remount.
// This hook only owns abort/sequence/enabled + stale-while-revalidate
// retention for an unchanged deps set.
export function useAsync(loader, deps = [], { enabled = true } = {}) {
  const [state, setState] = useState(() => ({
    loading: enabled,
    data: null,
    error: null,
    meta: undefined,
  }));

  const loaderRef = useRef(loader);
  const enabledRef = useRef(enabled);
  const controllerRef = useRef(null);
  const seqRef = useRef(0);
  const pendingRef = useRef(null);
  const previousDeps = useRef(null);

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
    let resolveRun;
    const runPromise = new Promise((resolve) => { resolveRun = resolve; });
    pendingRef.current = resolveRun;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    (async () => loaderRef.current({ signal: controller.signal }))()
      .then((payload) => {
        if (seqRef.current !== seq) return;
        const { data, meta } = normalize(payload);
        setState({ loading: false, data, error: null, meta });
        if (pendingRef.current === resolveRun) {
          pendingRef.current = null;
          resolveRun();
        }
      })
      .catch((error) => {
        if (seqRef.current !== seq) return;
        setState((prev) => ({ ...prev, loading: false, error }));
        if (pendingRef.current === resolveRun) {
          pendingRef.current = null;
          resolveRun();
        }
      });
    return runPromise;
  }, [abortCurrent]);

  useEffect(() => () => {
    previousDeps.current = null;
    abortCurrent();
  }, [abortCurrent]);

  useEffect(() => {
    // The caller supplies a variable-length list. Match React's dependency comparison.
    const previous = previousDeps.current;
    if (previous?.enabled === enabled && previous.deps.length === deps.length &&
        deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
    previousDeps.current = { enabled, deps };
    if (enabled) {
      startRun();
    } else {
      abortCurrent();
      setState((prev) => (prev.loading || prev.error ? { ...prev, loading: false, error: null } : prev));
    }
  }, [deps, enabled, startRun, abortCurrent]);

  return { ...state, reload: startRun };
}
