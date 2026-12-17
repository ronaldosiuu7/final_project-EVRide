// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCustomerResourceStore } from './customerResources.js';
import { createDeferred } from './test-utils.js';

function makeStore(overrides = {}) {
  return createCustomerResourceStore({
    wallet: vi.fn(async () => ({ data: { balance: 100 }, meta: {} })),
    rentals: vi.fn(async (params) => ({ data: [{ page: params.page }], meta: { total: 1 } })),
    documents: vi.fn(async () => ({ data: [], meta: {} })),
    walletTransactions: vi.fn(async (params) => ({ data: [{ page: params.page, type: params.type ?? null }], meta: { total: 1 } })),
    rentalDetail: vi.fn(async (params) => ({ data: { id: params.id }, meta: {} })),
    invoice: vi.fn(async (params) => ({ data: { id: `inv-${params.id}` }, meta: {} })),
    review: vi.fn(async (params) => ({ data: { id: `rev-${params.id}` }, meta: {} })),
    tickets: vi.fn(async (params) => ({ data: [{ page: params.page }], meta: { total: 1 } })),
    ticketDetail: vi.fn(async (params) => ({ data: { id: params.id }, meta: {} })),
    ticketAttachments: vi.fn(async (params) => ({ data: [{ owner_id: params.owner_id }], meta: {} })),
    ...overrides,
  });
}

describe('customerResources', () => {
  it.each(['resolve', 'reject'])('keeps fresh wallet data after switching back when the original read ends with %s', async (finish) => {
    const old = createDeferred();
    const wallet = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue({ data: { balance: 2 } });
    const store = makeStore({ wallet });
    store.setOwner('a');
    const pending = store.fetchEntry('wallet').catch(() => {});
    store.setOwner('b');
    store.setOwner('a');
    await store.fetchEntry('wallet');
    old[finish]({ data: { balance: 1 } });
    await pending;
    expect((await store.fetchEntry('wallet')).data.balance).toBe(2);
    expect(wallet).toHaveBeenCalledTimes(2);
  });

  it('dedupes concurrent subscribers into one fetch per entry', async () => {
    const run = createDeferred();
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

  it('clears the cache on user switch and sign-out, masking the previous owner\u2019s data', async () => {
    let balance = 111;
    const wallet = vi.fn(async () => ({ data: { balance }, meta: {} }));
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 111 }));
    expect(wallet).toHaveBeenCalledTimes(1);

    balance = 222;
    act(() => { store.setOwner('u2'); });
    // Masked synchronously: u1's retained balance must not paint for u2
    // while u2's entry is still in flight.
    expect(first.result.current.data).toBeNull();
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 222 }));

    balance = 333;
    act(() => { store.setOwner(null); });
    expect(first.result.current.data).toBeNull();
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(first.result.current.data).toEqual({ balance: 333 }));
  });

  it('does not let a previous owner\u2019s late resolution populate the cache', async () => {
    const runs = [createDeferred(), createDeferred()];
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

  it('retries a failed read on resource invalidation even with no cached entry', async () => {
    const rentals = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: [], meta: {} });
    const store = makeStore({ rentals });
    const hook = renderHook(() => store.useRentals());
    await waitFor(() => expect(hook.result.current.error?.message).toBe('offline'));
    await act(async () => { store.invalidateRentals(); });
    expect(hook.result.current.data).toEqual([]);
    expect(hook.result.current.error).toBeNull();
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

  it('clears mounted hook data on owner switch while the new owner fetch is in flight', async () => {
    const runB = createDeferred();
    const wallet = vi.fn()
      .mockResolvedValueOnce({ data: { balance: 10 }, meta: {} })
      .mockReturnValueOnce(runB.promise);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const hook = renderHook(() => store.useWallet());
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 10 }));

    act(() => { store.setOwner('u2'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.loading).toBe(true);

    await act(async () => { runB.resolve({ data: { balance: 20 }, meta: {} }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 20 }));
    expect(wallet).toHaveBeenCalledTimes(2);
  });

  it('does not keep the previous owner data when the new owner fetch fails', async () => {
    const failure = new Error('u2-boom');
    const wallet = vi.fn()
      .mockResolvedValueOnce({ data: { balance: 10 }, meta: {} })
      .mockRejectedValueOnce(failure);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const hook = renderHook(() => store.useWallet());
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 10 }));

    act(() => { store.setOwner('u2'); });
    await waitFor(() => expect(hook.result.current.error).toBe(failure));
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.loading).toBe(false);
    expect(wallet).toHaveBeenCalledTimes(2);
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
    const run = createDeferred();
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

  it('dedupes detail reads across subscribers and id types (History double-fetch)', async () => {
    const rentalDetail = vi.fn(async (params) => ({ data: { id: params.id }, meta: {} }));
    const invoice = vi.fn(async (params) => ({ data: { id: `inv-${params.id}` }, meta: {} }));
    const store = makeStore({ rentalDetail, invoice });
    store.setOwner('u1');

    // RentalDetail and InvoiceDialog mount in sequence for the same trip;
    // a numeric id and its string form are the same entry.
    const detail = renderHook(() => store.useRentalDetail('r1'));
    const dialogRental = renderHook(() => store.useRentalDetail(7));
    const dialogRentalAgain = renderHook(() => store.useRentalDetail('7'));
    const dialogInvoice = renderHook(() => store.useInvoice('7'));
    await waitFor(() => expect(detail.result.current.data).toEqual({ id: 'r1' }));
    await waitFor(() => expect(dialogRentalAgain.result.current.data).toEqual({ id: '7' }));
    await waitFor(() => expect(dialogInvoice.result.current.data).toEqual({ id: 'inv-7' }));
    expect(dialogRental.result.current.data).toEqual({ id: '7' });
    expect(rentalDetail).toHaveBeenCalledTimes(2);
    expect(rentalDetail).toHaveBeenCalledWith({ id: 'r1' }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(rentalDetail).toHaveBeenCalledWith({ id: '7' }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(invoice).toHaveBeenCalledTimes(1);
  });

  it('invalidateRentalDetail(id) refetches only that entry; invalidateInvoice() busts all', async () => {
    let version = 1;
    const rentalDetail = vi.fn(async (params) => ({ data: { id: params.id, v: version }, meta: {} }));
    const invoice = vi.fn(async (params) => ({ data: { id: params.id, v: version }, meta: {} }));
    const store = makeStore({ rentalDetail, invoice });
    store.setOwner('u1');

    const r1 = renderHook(() => store.useRentalDetail('r1'));
    const r2 = renderHook(() => store.useRentalDetail('r2'));
    const inv = renderHook(() => store.useInvoice('r1'));
    await waitFor(() => expect(inv.result.current.data).toEqual({ id: 'r1', v: 1 }));

    version = 2;
    act(() => { store.invalidateRentalDetail('r1'); });
    await waitFor(() => expect(r1.result.current.data).toEqual({ id: 'r1', v: 2 }));
    expect(r2.result.current.data).toEqual({ id: 'r2', v: 1 });
    expect(rentalDetail).toHaveBeenCalledTimes(3);

    act(() => { store.invalidateInvoice(); });
    await waitFor(() => expect(inv.result.current.data).toEqual({ id: 'r1', v: 2 }));
    expect(invoice).toHaveBeenCalledTimes(2);
  });

  it('list resources key by params and invalidateTickets()/invalidateWalletTransactions() bust every variant', async () => {
    let version = 1;
    const tickets = vi.fn(async (params) => ({ data: [{ page: params.page, v: version }], meta: { total: 1 } }));
    const walletTransactions = vi.fn(async (params) => ({ data: [{ page: params.page, type: params.type ?? null, v: version }], meta: { total: 1 } }));
    const store = makeStore({ tickets, walletTransactions });
    store.setOwner('u1');

    const ticketsP1 = renderHook(() => store.useTickets({ page: 1, page_size: 10 }));
    const ticketsP2 = renderHook(() => store.useTickets({ page: 2, page_size: 10 }));
    const txAll = renderHook(() => store.useWalletTransactions({ page: 1, page_size: 20 }));
    const txTopup = renderHook(() => store.useWalletTransactions({ type: 'TOPUP', page: 1, page_size: 20 }));
    await waitFor(() => expect(txTopup.result.current.data).toEqual([{ page: 1, type: 'TOPUP', v: 1 }]));
    expect(ticketsP1.result.current.data).toEqual([{ page: 1, v: 1 }]);
    expect(ticketsP2.result.current.data).toEqual([{ page: 2, v: 1 }]);
    expect(txAll.result.current.data).toEqual([{ page: 1, type: null, v: 1 }]);
    expect(tickets).toHaveBeenCalledTimes(2);
    expect(walletTransactions).toHaveBeenCalledTimes(2);

    version = 2;
    act(() => { store.invalidateTickets(); });
    await waitFor(() => expect(ticketsP2.result.current.data).toEqual([{ page: 2, v: 2 }]));
    expect(ticketsP1.result.current.data).toEqual([{ page: 1, v: 2 }]);
    expect(tickets).toHaveBeenCalledTimes(4);

    act(() => { store.invalidateWalletTransactions(); });
    await waitFor(() => expect(txAll.result.current.data).toEqual([{ page: 1, type: null, v: 2 }]));
    expect(txTopup.result.current.data).toEqual([{ page: 1, type: 'TOPUP', v: 2 }]);
    expect(walletTransactions).toHaveBeenCalledTimes(4);
  });

  it('useTicketAttachments builds the SUPPORT_TICKET owner params and is keyed by ticket id', async () => {
    const ticketAttachments = vi.fn(async (params) => ({ data: [{ owner_id: params.owner_id }], meta: {} }));
    const store = makeStore({ ticketAttachments });
    store.setOwner('u1');

    const first = renderHook(() => store.useTicketAttachments('t1'));
    const again = renderHook(() => store.useTicketAttachments('t1'));
    const other = renderHook(() => store.useTicketAttachments('t2'));
    await waitFor(() => expect(first.result.current.data).toEqual([{ owner_id: 't1' }]));
    expect(again.result.current.data).toEqual([{ owner_id: 't1' }]);
    expect(other.result.current.data).toEqual([{ owner_id: 't2' }]);
    expect(ticketAttachments).toHaveBeenCalledTimes(2);
    expect(ticketAttachments).toHaveBeenCalledWith(
      { owner_type: 'SUPPORT_TICKET', owner_id: 't1' },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    act(() => { store.invalidateTicketAttachments('t1'); });
    await waitFor(() => expect(ticketAttachments).toHaveBeenCalledTimes(3));
    expect(other.result.current.data).toEqual([{ owner_id: 't2' }]);
  });

  it('detail hooks do not fetch without an id and fetch once enabled', async () => {
    const invoice = vi.fn(async (params) => ({ data: { id: params.id }, meta: {} }));
    const review = vi.fn(async (params) => ({ data: { id: params.id }, meta: {} }));
    const store = makeStore({ invoice, review });
    store.setOwner('u1');

    const { result, rerender } = renderHook(
      ({ id }) => store.useInvoice(id),
      { initialProps: { id: null } },
    );
    const idleReview = renderHook(() => store.useReview(''));
    expect(invoice).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(idleReview.result.current.loading).toBe(false);

    rerender({ id: 'r9' });
    await waitFor(() => expect(result.current.data).toEqual({ id: 'r9' }));
    expect(invoice).toHaveBeenCalledTimes(1);
  });

  it('clears the new resources on owner switch like the original three', async () => {
    const invoice = vi.fn(async (params) => ({ data: { id: params.id }, meta: {} }));
    const ticketDetail = vi.fn(async (params) => ({ data: { id: params.id }, meta: {} }));
    const store = makeStore({ invoice, ticketDetail });
    store.setOwner('u1');

    const inv = renderHook(() => store.useInvoice('r1'));
    const ticket = renderHook(() => store.useTicketDetail('t1'));
    await waitFor(() => expect(ticket.result.current.data).toEqual({ id: 't1' }));
    expect(invoice).toHaveBeenCalledTimes(1);

    act(() => { store.setOwner('u2'); });
    await waitFor(() => expect(invoice).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(ticketDetail).toHaveBeenCalledTimes(2));
    expect(inv.result.current.data).toEqual({ id: 'r1' });
  });

  it('invalidateForEvent busts only the mapped resources; unknown events are a safe no-op', async () => {
    const counts = { wallet: 0, rentals: 0, walletTransactions: 0, tickets: 0, documents: 0 };
    const fetcher = (name) => vi.fn(async () => {
      counts[name] += 1;
      return { data: { v: counts[name] }, meta: {} };
    });
    const store = makeStore({
      wallet: fetcher('wallet'),
      rentals: fetcher('rentals'),
      walletTransactions: fetcher('walletTransactions'),
      tickets: fetcher('tickets'),
      documents: fetcher('documents'),
    });
    store.setOwner('u1');

    const wallet = renderHook(() => store.useWallet());
    const rentals = renderHook(() => store.useRentals());
    const walletTransactions = renderHook(() => store.useWalletTransactions());
    const tickets = renderHook(() => store.useTickets());
    const documents = renderHook(() => store.useDocuments());
    await waitFor(() => expect(documents.result.current.data).toEqual({ v: 1 }));
    expect(counts).toEqual({ wallet: 1, rentals: 1, walletTransactions: 1, tickets: 1, documents: 1 });

    act(() => { expect(store.invalidateForEvent('rental-created')).toBe(true); });
    await waitFor(() => expect(wallet.result.current.data).toEqual({ v: 2 }));
    await waitFor(() => expect(rentals.result.current.data).toEqual({ v: 2 }));
    expect(counts).toEqual({ wallet: 2, rentals: 2, walletTransactions: 1, tickets: 1, documents: 1 });

    act(() => { expect(store.invalidateForEvent('wallet-topped-up')).toBe(true); });
    await waitFor(() => expect(wallet.result.current.data).toEqual({ v: 3 }));
    await waitFor(() => expect(walletTransactions.result.current.data).toEqual({ v: 2 }));
    expect(counts).toEqual({ wallet: 3, rentals: 2, walletTransactions: 2, tickets: 1, documents: 1 });

    act(() => { expect(store.invalidateForEvent('ticket-created')).toBe(true); });
    await waitFor(() => expect(tickets.result.current.data).toEqual({ v: 2 }));
    expect(counts).toEqual({ wallet: 3, rentals: 2, walletTransactions: 2, tickets: 2, documents: 1 });

    act(() => { expect(store.invalidateForEvent('document-submitted')).toBe(true); });
    await waitFor(() => expect(documents.result.current.data).toEqual({ v: 2 }));
    expect(counts).toEqual({ wallet: 3, rentals: 2, walletTransactions: 2, tickets: 2, documents: 2 });

    // Cancelled and expired reservations bust the same rentals+wallet pair.
    act(() => { expect(store.invalidateForEvent('rental-cancelled')).toBe(true); });
    await waitFor(() => expect(rentals.result.current.data).toEqual({ v: 3 }));
    act(() => { expect(store.invalidateForEvent('rental-expired')).toBe(true); });
    await waitFor(() => expect(rentals.result.current.data).toEqual({ v: 4 }));
    await waitFor(() => expect(wallet.result.current.data).toEqual({ v: 5 }));
    expect(counts).toEqual({ wallet: 5, rentals: 4, walletTransactions: 2, tickets: 2, documents: 2 });

    act(() => { expect(store.invalidateForEvent('no-such-event')).toBe(false); });
    expect(counts).toEqual({ wallet: 5, rentals: 4, walletTransactions: 2, tickets: 2, documents: 2 });
  });

  it('masks retained data and meta across a synchronous A\u2192B\u2192A switch while pending', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const wallet = vi.fn(() => runs[call++].promise);
    const store = makeStore({ wallet });
    store.setOwner('a');

    const hook = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(1);
    await act(async () => { runs[0].resolve({ data: { balance: 1 }, meta: { tag: 'a' } }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 1 }));
    expect(hook.result.current.meta).toEqual({ tag: 'a' });

    act(() => {
      store.setOwner('b');
      store.setOwner('a');
    });
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.meta).toBeUndefined();
    expect(hook.result.current.loading).toBe(true);

    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));
    await act(async () => { runs[1].resolve({ data: { balance: 2 }, meta: { tag: 'a2' } }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 2 }));
    expect(hook.result.current.meta).toEqual({ tag: 'a2' });
  });

  it('ignores late success and rejection from previous owners even if the fetcher ignores abort', async () => {
    const runs = [createDeferred(), createDeferred(), createDeferred(), createDeferred()];
    let call = 0;
    const wallet = vi.fn(() => runs[call++].promise);
    const store = makeStore({ wallet });
    store.setOwner('a');

    const hook = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(1);

    act(() => { store.setOwner('b'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.error).toBeNull();

    // a's fetch resolves late with the signal ignored: must not publish.
    await act(async () => { runs[0].resolve({ data: { balance: 1 }, meta: {} }); });
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.loading).toBe(true);

    await act(async () => { runs[1].resolve({ data: { balance: 2 }, meta: {} }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 2 }));

    act(() => { store.setOwner('c'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(3));
    act(() => { store.setOwner('d'); });
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(4));

    // c's fetch rejects late with the signal ignored: must not surface.
    await act(async () => { runs[2].reject(new Error('late-c')); });
    expect(hook.result.current.data).toBeNull();
    expect(hook.result.current.error).toBeNull();

    await act(async () => { runs[3].resolve({ data: { balance: 4 }, meta: {} }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 4 }));
    expect(hook.result.current.error).toBeNull();
  });

  it('masks a previous owner error across a rapid switch and ignores its late rejection', async () => {
    const runs = [createDeferred(), createDeferred(), createDeferred()];
    let call = 0;
    const wallet = vi.fn(() => runs[call++].promise);
    const store = makeStore({ wallet });
    store.setOwner('a');

    const hook = renderHook(() => store.useWallet());
    const failure = new Error('a-failed');
    await act(async () => { runs[0].reject(failure); });
    await waitFor(() => expect(hook.result.current.error).toBe(failure));

    act(() => { store.setOwner('b'); });
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.data).toBeNull();
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(2));

    act(() => { store.setOwner('a'); });
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.data).toBeNull();
    await waitFor(() => expect(wallet).toHaveBeenCalledTimes(3));

    await act(async () => { runs[1].reject(new Error('late-b')); });
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.data).toBeNull();

    await act(async () => { runs[2].resolve({ data: { balance: 3 }, meta: {} }); });
    await waitFor(() => expect(hook.result.current.data).toEqual({ balance: 3 }));
    expect(hook.result.current.error).toBeNull();
  });

  it('batch invalidation retains same-owner data on failure while refreshing other resources', async () => {
    const failure = new Error('wallet-down');
    let walletCalls = 0;
    const wallet = vi.fn(async () => {
      walletCalls += 1;
      if (walletCalls === 2) throw failure;
      return { data: { balance: walletCalls }, meta: {} };
    });
    let rentalsCalls = 0;
    const rentals = vi.fn(async () => {
      rentalsCalls += 1;
      return { data: [{ v: rentalsCalls }], meta: { total: 1 } };
    });
    const store = makeStore({ wallet, rentals });
    store.setOwner('u1');

    const walletHook = renderHook(() => store.useWallet());
    const rentalsHook = renderHook(() => store.useRentals());
    await waitFor(() => expect(walletHook.result.current.data).toEqual({ balance: 1 }));
    await waitFor(() => expect(rentalsHook.result.current.data).toEqual([{ v: 1 }]));

    act(() => { store.invalidateForEvent('rental-created'); });
    await waitFor(() => expect(rentalsHook.result.current.data).toEqual([{ v: 2 }]));
    await waitFor(() => expect(walletHook.result.current.error).toBe(failure));
    expect(walletHook.result.current.data).toEqual({ balance: 1 });
    expect(walletHook.result.current.meta).toEqual({});
    expect(walletCalls).toBe(2);
    expect(rentalsCalls).toBe(2);
  });

  it('remount after an owner switch never exposes the previous owner entry or late result', async () => {
    const runs = [createDeferred(), createDeferred()];
    let call = 0;
    const wallet = vi.fn(() => runs[call++].promise);
    const store = makeStore({ wallet });
    store.setOwner('u1');

    const first = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(1);
    act(() => { store.setOwner('u2'); });
    first.unmount();

    const second = renderHook(() => store.useWallet());
    expect(wallet).toHaveBeenCalledTimes(2);
    expect(second.result.current.data).toBeNull();
    expect(second.result.current.loading).toBe(true);

    await act(async () => { runs[0].resolve({ data: { balance: 1 }, meta: {} }); });
    expect(second.result.current.data).toBeNull();

    await act(async () => { runs[1].resolve({ data: { balance: 2 }, meta: {} }); });
    await waitFor(() => expect(second.result.current.data).toEqual({ balance: 2 }));
    expect(wallet).toHaveBeenCalledTimes(2);
  });
});
