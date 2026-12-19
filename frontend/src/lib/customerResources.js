import { useCallback, useEffect, useState } from 'react';
import { api, getSnapshot, subscribe } from './api.js';
import { useAsync } from './useAsync.js';
import { abortError, stableStringify } from './fetchHelpers.js';

// Read-side owner for the customer wallet / rentals / documents resources,
// extended to wallet transactions, rental detail, invoice, review, tickets
// (list/detail/attachments). Sits above useAsync (whose contract is
// untouched): useAsync still owns per-component loading/error/previous-data
// state, this module owns the keyed cache, in-flight dedupe and explicit
// invalidation. Mutations stay in pages (ADR-0001); pages call the grouped
// invalidateForEvent (or a granular invalidate* for non-event refreshes)
// only after their own mutation succeeds.
//
// Deliberately EXCLUDED (caching semantics would be wrong, do not force in):
// - GPS latest/history (RentalsPage): live in-trip telemetry. A cached
//   "latest" point / trail would be served stale on remount for the whole
//   ownership session, freezing position and distance; freshness there is
//   per-mount, not per-session. Stays a hand-rolled useAsync read.
// - getDocumentSensitive (ProfilePage): not a render read but a one-shot
//   imperative step chained into downloadFile -> object-URL preview, and it
//   returns short-lived signed URLs for sensitive KYC images. Caching that
//   envelope would retain sensitive URLs in memory until invalidation/owner
//   change and could replay an expired URL; it has no concurrent subscribers
//   to dedupe. Stays an imperative api call in the page.
//
// Promotions deliberately stay OUT of this store (reload-local useAsync at
// the landing ContentSections, CustomerPages overview and WalletPage):
// - The landing section is mounted across logout -> login as another user
//   and guards that by keying its subtree with the user id (remount per
//   account); the two customer pages unmount on sign-out navigation. Pulling promotions in
//   would churn that just-landed wiring for no invalidation gain.
// - No domain event in this store invalidates promotions; the landing
//   claim reloads its own query on success.
//
// Cache keys are `${resource}|${ownerId}|${params}`. Including the owner
// namespaces entries per account, and setOwner() additionally clears
// everything (and aborts in-flight fetches) when the signed-in user
// changes or signs out, so no entry can leak across accounts and a late
// resolution from the previous owner cannot repopulate the cache.

export function createCustomerResourceStore(fetchers) {
  const cache = new Map(); // key -> payload ({ data, meta } envelope from api)
  const inflight = new Map(); // key -> { promise, controller }
  const listeners = new Set();
  let ownerId = null;
  let ownershipToken = 0; // bumped on every identity change, including A -> B -> A

  const keyFor = (resource, params) => `${resource}|${ownerId ?? 'anonymous'}|${stableStringify(params ?? {})}`;

  function notify(keys) {
    listeners.forEach((listener) => listener(keys));
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // Auth seam: called by the singleton wiring on every auth snapshot.
  // Same-id emissions (token refresh, profile sync) keep the cache;
  // any identity change clears it and aborts in-flight fetches.
  function setOwner(nextId) {
    const next = nextId != null ? String(nextId) : null;
    if (next === ownerId) return;
    ownerId = next;
    ownershipToken += 1;
    cache.clear();
    inflight.forEach(({ controller }) => controller.abort());
    inflight.clear();
    notify(['*']);
  }

  function fetchEntry(resource, params) {
    const key = keyFor(resource, params);
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    const existing = inflight.get(key);
    if (existing) return existing.promise;

    const controller = new AbortController();
    const entry = { controller, promise: null };
    inflight.set(key, entry);
    entry.promise = (async () => {
      try {
        // The store owns this signal: a subscriber unmounting must not
        // cancel a fetch other subscribers (or the cache) still need.
        const payload = await fetchers[resource](params ?? {}, { signal: controller.signal });
        // A transport can finish even after invalidation aborted its signal.
        if (controller.signal.aborted) throw abortError();
        cache.set(key, payload);
        return payload;
      } finally {
        if (inflight.get(key) === entry) inflight.delete(key);
      }
    })();
    return entry.promise;
  }

  // params omitted -> every cached variant of the resource (all pages/filters).
  function invalidate(resource, params) {
    const exact = params !== undefined ? keyFor(resource, params) : null;
    const matches = (key) => exact ? key === exact : key.startsWith(`${resource}|`);
    for (const key of cache.keys()) {
      if (matches(key)) cache.delete(key);
    }
    for (const [key, pending] of inflight) {
      if (!matches(key)) continue;
      pending.controller.abort();
      inflight.delete(key);
    }
    // Failed reads leave no cache entry, but their subscribers still need retry notifications.
    notify([exact ?? resource]);
  }

  function useEntry(resource, params, { enabled = true } = {}) {
    const paramsKey = stableStringify(params ?? {});
    const entryKey = keyFor(resource, params);
    const [epoch, setEpoch] = useState(0);

    useEffect(() => subscribe((keys) => {
      if (keys.includes('*') || keys.includes(resource) || keys.includes(entryKey)) {
        setEpoch((value) => value + 1);
      }
    }), [resource, entryKey]);

    // useAsync retains the last success on failure. Keep its owner with it.
    const query = useAsync(async () => {
      const token = ownershipToken;
      try {
        return { token, payload: await fetchEntry(resource, JSON.parse(paramsKey)) };
      } catch (error) {
        throw { token, error };
      }
    }, [paramsKey, epoch], { enabled });
    const payload = query.data?.token === ownershipToken ? query.data.payload : null;

    // Reload-through-resource: invalidating own key refetches every
    // subscriber of it (layout included) with one deduped fetch.
    const reload = useCallback(
      () => invalidate(resource, JSON.parse(paramsKey)),
      [resource, paramsKey],
    );
    return {
      loading: query.loading,
      data: payload?.data ?? null,
      error: query.error?.token === ownershipToken ? query.error.error : null,
      meta: payload?.meta,
      reload,
    };
  }

  const useWallet = ({ enabled = true } = {}) => useEntry('wallet', undefined, { enabled });
  const useWalletSummary = ({ enabled = true } = {}) => useEntry('walletSummary', undefined, { enabled });
  const useMyTopups = (params = { status: 'PENDING', page: 1, page_size: 20 }, { enabled = true } = {}) =>
    useEntry('walletTopups', params, { enabled });
  const useRentals = (params = { page: 1, page_size: 20 }, { enabled = true } = {}) => useEntry('rentals', params, { enabled });
  const useRentalSummary = (params = {}, { enabled = true } = {}) => useEntry('rentalSummary', params, { enabled });
  const useDocuments = (params = { page: 1, page_size: 100 }, { enabled = true } = {}) => useEntry('documents', params, { enabled });
  const useWalletTransactions = (params = { page: 1, page_size: 20 }, { enabled = true } = {}) => useEntry('walletTransactions', params, { enabled });
  const useTickets = (params = { page: 1, page_size: 20 }, { enabled = true } = {}) => useEntry('tickets', params, { enabled });

  // Detail resources are keyed by a single id (normalized to string so a
  // numeric and a string id for the same entity share one entry) and stay
  // disabled while no id is selected.
  const detailParams = (id) => ({ id: id == null || id === '' ? null : String(id) });
  const useDetail = (resource, id, { enabled = true } = {}) =>
    useEntry(resource, detailParams(id), { enabled: enabled && id != null && id !== '' });
  const useRentalDetail = (rentalId, options) => useDetail('rentalDetail', rentalId, options);
  const useInvoice = (rentalId, options) => useDetail('invoice', rentalId, options);
  const useReview = (rentalId, options) => useDetail('review', rentalId, options);
  const useTicketDetail = (ticketId, options) => useDetail('ticketDetail', ticketId, options);
  const useTicketAttachments = (ticketId, { enabled = true } = {}) =>
    useEntry(
      'ticketAttachments',
      { owner_type: 'SUPPORT_TICKET', owner_id: ticketId == null || ticketId === '' ? null : String(ticketId) },
      { enabled: enabled && ticketId != null && ticketId !== '' },
    );

  // params/id omitted -> every cached variant of the resource.
  const invalidateOptional = (resource, params) =>
    (params === undefined ? invalidate(resource) : invalidate(resource, params));
  const invalidateDetail = (resource, id) =>
    (id === undefined ? invalidate(resource) : invalidate(resource, detailParams(id)));

  // Domain-event grouped invalidation: the post-mutation pairing tuples
  // that pages used to hand-write stay local to this read store (the pages
  // still own the mutations and fire the event only after success — never
  // on failure or identity-abort paths; ADR-0001). Each entry busts every
  // cached variant of its resources, exactly like the granular calls it
  // replaces. Manual refresh-all call sites (overview/layout reloads) are
  // not domain events and keep the granular invalidators below.
  // Review submission deliberately has NO event: HistoryPage's ReviewBlock
  // intentionally does not invalidate after a successful review (see the
  // comment there), so no 'review-submitted' entry exists.
  // An unknown event name is a safe no-op returning false: a typo must
  // never throw into a page's already-committed success path. Known
  // events return true.
  const DOMAIN_EVENT_RESOURCES = {
    'rental-created': ['rentals', 'rentalSummary', 'wallet', 'walletSummary'],
    'rental-cancelled': ['rentals', 'rentalSummary', 'wallet', 'walletSummary'],
    'rental-expired': ['rentals', 'rentalSummary', 'wallet', 'walletSummary'],
    'wallet-topped-up': ['wallet', 'walletSummary', 'walletTopups', 'walletTransactions'],
    'ticket-created': ['tickets'],
    'document-submitted': ['documents'],
  };
  function invalidateForEvent(eventName) {
    const resources = DOMAIN_EVENT_RESOURCES[eventName];
    if (!resources) return false;
    resources.forEach((resource) => invalidate(resource));
    return true;
  }

  return {
    useWallet,
    useWalletSummary,
    useMyTopups,
    useRentals,
    useRentalSummary,
    useDocuments,
    useWalletTransactions,
    useRentalDetail,
    useInvoice,
    useReview,
    useTickets,
    useTicketDetail,
    useTicketAttachments,
    setOwner,
    subscribe,
    fetchEntry,
    invalidate,
    invalidateWallet: () => invalidate('wallet'),
    invalidateRentals: () => invalidate('rentals'),
    invalidateDocuments: () => invalidate('documents'),
    invalidateWalletTransactions: (params) => invalidateOptional('walletTransactions', params),
    invalidateRentalDetail: (id) => invalidateDetail('rentalDetail', id),
    invalidateInvoice: (id) => invalidateDetail('invoice', id),
    invalidateReview: (id) => invalidateDetail('review', id),
    invalidateTickets: (params) => invalidateOptional('tickets', params),
    invalidateTicketDetail: (id) => invalidateDetail('ticketDetail', id),
    invalidateTicketAttachments: (ticketId) => invalidateOptional(
      'ticketAttachments',
      ticketId === undefined
        ? undefined
        : { owner_type: 'SUPPORT_TICKET', owner_id: String(ticketId) },
    ),
    invalidateForEvent,
    clear: () => setOwner(null),
  };
}

// Singleton wired to the real transport seam and auth snapshots. Not
// exported: callers use the named hooks/invalidators below, and the
// factory's internals (fetchEntry/subscribe/setOwner) stay test seams.
const customerResources = createCustomerResourceStore({
  wallet: (_params, { signal }) => api.getWallet({ signal }),
  walletSummary: (_params, { signal }) => api.getWalletSummary({ signal }),
  walletTopups: (params, { signal }) => api.getMyTopups(params, { signal }),
  rentals: (params, { signal }) => api.getRentals(params, { signal }),
  rentalSummary: (params, { signal }) => api.getRentalSummary(params, { signal }),
  documents: (params, { signal }) => api.getDocuments(params, { signal }),
  walletTransactions: (params, { signal }) => api.getWalletTransactions(params, { signal }),
  rentalDetail: (params, { signal }) => api.getRental(params.id, { signal }),
  invoice: (params, { signal }) => api.getInvoice(params.id, { signal }),
  review: (params, { signal }) => api.getReview(params.id, { signal }),
  tickets: (params, { signal }) => api.getTickets(params, { signal }),
  ticketDetail: (params, { signal }) => api.getTicket(params.id, { signal }),
  ticketAttachments: (params, { signal }) => api.getTicketAttachments(params, { signal }),
});

customerResources.setOwner(getSnapshot().user?.id ?? null);
subscribe((snapshot) => customerResources.setOwner(snapshot.user?.id ?? null));

export const useWallet = customerResources.useWallet;
export const useWalletSummary = customerResources.useWalletSummary;
export const useMyTopups = customerResources.useMyTopups;
export const useRentals = customerResources.useRentals;
export const useRentalSummary = customerResources.useRentalSummary;
export const useDocuments = customerResources.useDocuments;
export const useWalletTransactions = customerResources.useWalletTransactions;
export const useRentalDetail = customerResources.useRentalDetail;
export const useInvoice = customerResources.useInvoice;
export const useReview = customerResources.useReview;
export const useTickets = customerResources.useTickets;
export const useTicketDetail = customerResources.useTicketDetail;
export const useTicketAttachments = customerResources.useTicketAttachments;
export const invalidateWallet = customerResources.invalidateWallet;
export const invalidateRentals = customerResources.invalidateRentals;
export const invalidateDocuments = customerResources.invalidateDocuments;
export const invalidateForEvent = customerResources.invalidateForEvent;
