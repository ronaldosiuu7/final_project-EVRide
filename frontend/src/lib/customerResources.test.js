// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCustomerResourceStore } from './customerResources.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeStore(overrides = {}) {
  return createCustomerResourceStore({
    wallet: vi.fn(async () => ({ data: { balance: 100 }, meta: {} })),
    rentals: vi.fn(async (params) => ({ data: [{ page: params.page }], meta: { total: 1 } })),
    documents: vi.fn(async () => ({ data: [], meta: {} })),
    ...overrides,
  });
}

describe('customerResources', () => {
  it('dedupes concurrent subscribers into one fetch per entry', async () => {
    const run = deferred();
    const wallet = vi.fn(() => run.promise);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    const second = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(1);

    await act(async () => { run.resolve({ data: { balance: 5 }, meta: {} }); });
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 5 }));
    await waitFor(() => expect(second.result.current.data).toEqual({ balance: 5 }));
    expect(wallet).toHaveBeenCalledTimes(1);
  });

  it('serves later subscribers from cache without refetching', async () => {
    const wallet = vi.fn(async () => ({ data: { balance: 7 }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 7 }));
    first.unmount();

    const second = renderHook(() => store.useWallet());
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.data).toEqual({ balance: 7 });
    expect(wallet).toHaveBeenCalledTimes(1);
  });

  it('invalidation refetches every subscriber of the resource once', async () => {
    let balance = 100;
    const wallet = vi.fn(async () => ({ data: { balance }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    const second = renderHook(() => store.useWallet());
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 100 }));

    balance = 250;
    act(() => { store.invalidateWallet(); });
    await waitFor(() => expect(second.result.current.data).toEqual({ balance: 250 }));
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 250 }));
    expect(wallet).toHaveBeenCalledTimes(2);
  });

  it('keys entries by serialized params, dropping undefined values', async () => {
    const rentals = vi.fn(async (params) => ({ data: [{ page: params.page, status: params.status ?? null }], meta: {} }));
    const store = makeStore({ rentals });
    store.setOwner('u1');

    const page1 = renderHook(() => store.useRentals({ page: 1, page_size: 20 }));
    const page1Again = renderHook(() => store.useRentals({ page_size: 20, page: 1, status: undefined }));
    const page2 = renderHook(() => store.useRentals({ page: 2, page_size: 20 }));
    await waitFor(() => expect(page1.result.current.data).toEqual([{ page: 1, status: null }]));
    await waitFor(() => expect(page2.result.current.data).toEqual([{ page: 2, status: null }]));
    expect(page1Again.result.current.data).toEqual([{ page: 1, status: null }]);
    expect(rentals).toHaveBeenCalledTimes(2);
  });

  it('clears the cache on user switch and sign-out', async () => {
    const wallet = vi.fn(async () => ({ data: { balance: 1 }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 1 }));
    expect(wallet).toHaveBeenCalledTimes(1);

    act(() => { store.setOwner('u2'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 1 }));

    act(() => { store.setOwner(null); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(3));
  });

  it('does not let a previous owner\u2019s late resolution populate the cache', async () => {
    const runs = [deferred(), deferred()];
    let call = 0;
    const wallet = vi.fn(() => runs[call++].promise);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const hook = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(1);

    act(() => { store.setOwner('u2'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));

    await act(async () => { runs[0].resolve({ data: { balance: 999 }, meta: {} }); });
    await act(async () => { runs[1].resolve({ data: { balance: 2 }, meta: {} }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 2 }));
  });

  it('surfaces fetch errors, does not cache them, and retries on next mount', async () => {
    const failure = new Error('boom');
    const wallet = vi.fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue({ data: { balance: 3 }, meta: {} });
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    await waitFor(() => expect(first.result.current.error).toBe(failure));
    expect(first.result.current.data).toBeNull();
    first.unmount();

    const second = renderHook(() => store.useWallet());
    await waitFor(() => expect(second.result.current.data).toEqual({ balance: 3 }));
    expect(second.result.current.error).toBeNull();
    expect(wallet).toHaveBeenCalledTimes(2);
  });

  it('keeps previous data when a reload-through-resource fails', async () => {
    const failure = new Error('nope');
    const wallet = vi.fn()
      .mockResolvedValueOnce({ data: { balance: 10 }, meta: {} })
      .mockRejectedValueOnce(failure);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const hook = renderHook(() => store.useWallet());
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 10 }));

    act(() => { hook.result.current.reload(); });
    await waitFor(() => expect(hook.result.current.error).toBe(failure));
    expect(hook.result.current.data).toEqual({ balance: 10 });
    expect(hook.result.current.loading).toBe(false);
  });

  it('reload() invalidates through the resource so other subscribers converge', async () => {
    let balance = 1;
    const wallet = vi.fn(async () => ({ data: { balance }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const layout = renderHook(() => store.useWallet());
    const page = renderHook(() => store.useWallet());
    await waitFor(() => expect(layout.result.current.data).toEqual({ balance: 1 }));

    balance = 2;
    act(() => { page.result.current.reload(); });
    await waitFor(() => expect(layout.result.current.data).toEqual({ balance: 2 }));
    await waitFor(() => expect(page.result.current.data).toEqual({ balance: 2 }));
    expect(wallet).toHaveBeenCalledTimes(2);
  });

  it('one subscriber unmounting does not abort the shared fetch', async () => {
    const run = deferred();
    let signal;
    const wallet = vi.fn((_params, { signal: s }) => { signal = s; return run.promise; });
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    const second = renderHook(() => store.useWallet());
    first.unmount();
    expect(signal.aborted).toBe(false);

    await act(async () => { run.resolve({ data: { balance: 8 }, meta: {} }); });
    await waitFor(() => expect(second.result.current.data).toEqual({ balance: 8 }));
    expect(wallet).toHaveBeenCalledTimes(1);
  });

  it('does not fetch while disabled', async () => {
    const wallet = vi.fn(async () => ({ data: { balance: 1 }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const { result, rerender } = renderHook(
      ({ enabled }) => store.useWallet({ enabled }),
      { initialProps: { enabled: false } },
    );
    expect(wallet).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toEqual({ balance: 1 }));
    expect(wallet).toHaveBeenCalledTimes(1);
  });
});
