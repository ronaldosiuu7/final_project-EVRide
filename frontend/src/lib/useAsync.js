import { useCallback, useEffect, useState } from 'react';

export function useAsync(task, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });

  const reload = useCallback(() => {
    let active = true;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    Promise.resolve()
      .then(task)
      .then((payload) => { if (active) setState({ loading: false, data: payload?.data ?? payload, meta: payload?.meta, error: null }); })
      .catch((error) => { if (active) setState({ loading: false, data: null, error }); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => reload(), [reload]);

  return { ...state, reload };
}
