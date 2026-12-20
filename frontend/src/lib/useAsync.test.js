// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAsync } from './useAsync.js';
import { createDeferred } from './test-utils.js';

describe('useAsync', () => {
  it('compares dependency values even when the array is recreated', async () => {
    const loader = vi.fn(async () => 'ok');
    const { rerender, result } = renderHook(({ key }) => useAsync(loader, [key, NaN]), {
      initialProps: { key: 0 },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ key: 0 });
    expect(loader).toHaveBeenCalledTimes(1);
    rerender({ key: -0 });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('runs on mount and unwraps an envelope payload into data and meta', async () => {
    const { result } = renderHook(() => useAsync(
      async () => ({ data: [1, 2], meta: { total: 2 } }),
      [],
    ));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual([1, 2]);
    expect(result.current.meta).toEqual({ total: 2 });
    expect(result.current.error).toBeNull();
  });

  it('passes page objects and raw values through as data with undefined meta', async () => {
    const page = { items: [{ id: 1 }], total: 1, page: 1, pageSize: 20, totalPages: 1 };
    const first = renderHook(() => useAsync(async () => page, []));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.data).toBe(page);
    expect(first.result.current.meta).toBeUndefined();

    const second = renderHook(() => useAsync(async () => 42, []));
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.data).toBe(42);
    expect(second.result.current.meta).toBeUndefined();
  });

  it('surfaces errors from async and sync loader failures', async () => {
    const failure = new Error('boom');
    const asyncFail = renderHook(() => useAsync(async () => { throw failure; }, []));
    await waitFor(() => expect(asyncFail.result.current.error).toBe(failure));
    expect(asyncFail.result.current.loading).toBe(false);

    const syncFail = renderHook(() => useAsync(() => { throw failure; }, []));
    await waitFor(() => expect(syncFail.result.current.error).toBe(failure));
  });

  it('keeps previous data while reloading and after a failed reload', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const { result } = renderHook(() => useAsync(() => runs[call++].promise, []));
    await act(async () => { runs[0].resolve('first'); });
    await waitFor(() => expect(result.current.data).toBe('first'));

    act(() => { result.current.reload(); });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBe('first');

    const failure = new Error('nope');
    await act(async () => { runs[1].reject(failure); });
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBe('first');
    expect(result.current.loading).toBe(false);
  });

  it('aborts the previous run on reload and drops its late resolution', async () => {
    const runs = [createDeferred(), createDeferred()];
    const signals = [];
    let call = 0;
    const { result } = renderHook(() => useAsync(({ signal }) => {
      signals.push(signal);
      return runs[call++].promise;
    }, []));

    act(() => { result.current.reload(); });
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    await act(async () => { runs[1].resolve('second'); });
    await act(async () => { runs[0].resolve('first-late'); });
    expect(result.current.data).toBe('second');
    expect(result.current.error).toBeNull();
  });

  it('does not surface AbortError from a superseded run', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const { result } = renderHook(() => useAsync(() => runs[call++].promise, []));
    act(() => { result.current.reload(); });
    await act(async () => { runs[1].resolve('ok'); });

    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    await act(async () => { runs[0].reject(abortError); });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe('ok');
    expect(result.current.loading).toBe(false);
  });

  it('runs only the latest loader when deps change', async () => {
    const runs = [createDeferred(), createDeferred()];
    const seenDeps = [];
    let call = 0;
    const { result, rerender } = renderHook(
      ({ dep }) => useAsync(() => {
        seenDeps.push(dep);
        return runs[call++].promise;
      }, [dep]),
      { initialProps: { dep: 'a' } },
    );
    rerender({ dep: 'b' });
    expect(seenDeps).toEqual(['a', 'b']);

    await act(async () => { runs[0].resolve('stale'); });
    await act(async () => { runs[1].resolve('fresh'); });
    expect(result.current.data).toBe('fresh');
  });

  it('does not run while disabled, runs when enabled, and aborts when disabled mid-flight', async () => {
    const runs = [createDeferred(), createDeferred()];
    const signals = [];
    let call = 0;
    const loader = vi.fn(({ signal }) => {
      signals.push(signal);
      return runs[call++].promise;
    });
    const { result, rerender } = renderHook(
      ({ enabled }) => useAsync(loader, [], { enabled }),
      { initialProps: { enabled: false } },
    );
    expect(loader).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);

    rerender({ enabled: true });
    expect(loader).toHaveBeenCalledTimes(1);
    await act(async () => { runs[0].resolve('ran'); });
    await waitFor(() => expect(result.current.data).toBe('ran'));

    act(() => { result.current.reload(); });
    expect(result.current.loading).toBe(true);
    rerender({ enabled: false });
    expect(signals[1].aborted).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe('ran');

    await act(async () => { runs[1].resolve('late'); });
    expect(result.current.data).toBe('ran');
  });

  it('reload() promise never rejects and resolves immediately when superseded', async () => {
    const runs = [createDeferred(), createDeferred(), createDeferred()];
    let call = 0;
    const { result } = renderHook(() => useAsync(() => runs[call++].promise, []));

    let firstReload;
    act(() => { firstReload = result.current.reload(); });
    let secondReload;
    act(() => { secondReload = result.current.reload(); });
    await expect(firstReload).resolves.toBeUndefined();

    await act(async () => { runs[2].reject(new Error('fail')); });
    await expect(secondReload).resolves.toBeUndefined();
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it('aborts on unmount without further state updates', async () => {
    const run = createDeferred();
    let signal;
    const { result, unmount } = renderHook(() => useAsync(({ signal: s }) => {
      signal = s;
      return run.promise;
    }, []));
    expect(result.current.loading).toBe(true);

    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => { run.resolve('late'); });
  });

  it('keeps data and meta on refetch, including after a failed reload', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const loader = () => runs[call++].promise;
    const { result, rerender } = renderHook(() => useAsync(loader, []));
    await act(async () => { runs[0].resolve({ data: 'first', meta: { total: 1 } }); });
    await waitFor(() => expect(result.current.data).toBe('first'));

    // Re-render with unchanged deps: no clear, no fresh run.
    rerender();
    expect(call).toBe(1);
    expect(result.current.data).toBe('first');

    act(() => { result.current.reload(); });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBe('first');
    expect(result.current.meta).toEqual({ total: 1 });

    const failure = new Error('nope');
    await act(async () => { runs[1].reject(failure); });
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBe('first');
    expect(result.current.meta).toEqual({ total: 1 });
    expect(result.current.loading).toBe(false);
  });

  it('keeps retained data across a dep change until the new run settles', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const { result, rerender } = renderHook(
      ({ dep }) => useAsync(() => runs[call++].promise, [dep]),
      { initialProps: { dep: 'a' } },
    );
    await act(async () => { runs[0].resolve('first'); });
    await waitFor(() => expect(result.current.data).toBe('first'));

    rerender({ dep: 'b' });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBe('first');

    const failure = new Error('nope');
    await act(async () => { runs[1].reject(failure); });
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBe('first');
    expect(result.current.loading).toBe(false);
  });
});
