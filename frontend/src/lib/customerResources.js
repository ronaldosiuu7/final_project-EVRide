import { useCallback, useEffect, useRef, useState } from 'react';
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
// - No domain event below busts promotions: the only promotions mutation
//   (landing claim) already reloads its own query on success, and no
//   pairing tuple at any mutation site includes them. Deletion test:
//   moving them into the store would delete only three identical
//   `api.promotions` loaders while adding a fetcher, a hook and owner
//   wiring — locality gained: none. Revisit only if an event must bust
//   promotions.
//
// Cache keys are `${resource}|${ownerId}|${params}`. Including the owner
// namespaces entries per account, and setOwner() additionally clears
// everything (and aborts in-flight fetches) when the signed-in user
// changes or signs out, so no entry can leak across accounts and a late
// resolution from the previous owner cannot repopulate the cache.
// Errors are not cached: a failed fetch evicts the entry so the next
// subscriber retries, while already-mounted hooks keep previous data
// via useAsync for same-owner refetches. On an owner change the store
// notify below only bumps the epoch (a retaining refetch), so useEntry
// owns the owner boundary itself: it masks retained hook state as
// empty/loading until the new owner's run settles, instead of rendering
// the previous owner's data during the new owner's loading/error.

export function createCustomerResourceStore(fetchers) {
  const cache = new Map(); // key -> payload ({ data, meta } envelope from api)
  const inflight = new Map(); // key -> { promise, controller }
  const generations = new Map(); // key -> number, bumped on invalidation/owner change
  const listeners = new Set();
  let ownerId = null;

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
    cache.clear();
    inflight.forEach(({ controller }) => controller.abort());
    inflight.clear();
    generations.clear();
    notify(['*']);
  }

  function fetchEntry(resource, params) {
    const key = keyFor(resource, params);
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    const existing = inflight.get(key);
    if (existing) return existing.promise;

    const generation = generations.get(key) ?? 0;
    const controller = new AbortController();
    const entry = { controller, promise: null };
    entry.promise = (async () => {
      try {
        // The store owns this signal: a subscriber unmounting must not
        // cancel a fetch other subscribers (or the cache) still need.
        const payload = await fetchers[resource](params ?? {}, { signal: controller.signal });
        if ((generations.get(key) ?? 0) !== generation) throw abortError();
        cache.set(key, payload);
        return payload;
      } catch (error) {
        if ((generations.get(key) ?? 0) === generation) cache.delete(key);
        throw error;
      } finally {
        if (inflight.get(key) === entry) inflight.delete(key);
      }
    })();
    inflight.set(key, entry);
    return entry.promise;
  }

  // params omitted -> every cached variant of the resource (all pages/filters).
  function invalidate(resource, params) {
    const exact = params !== undefined ? keyFor(resource, params) : null;
    const affected = new Set();
    [cache, inflight, generations].forEach((map) => {
      map.forEach((_, key) => {
        if (exact ? key === exact : key.startsWith(`${resource}|`)) affected.add(key);
      });
    });
    if (exact) affected.add(exact);
    affected.forEach((key) => {
      generations.set(key, (generations.get(key) ?? 0) + 1);
      cache.delete(key);
      const pending = inflight.get(key);
      if (pending) {
        pending.controller.abort();
        inflight.delete(key);
      }
    });
    if (affected.size) notify([...affected]);
  }

  function useEntry(resource, params, { enabled = true } = {}) {
    const paramsKey = stableStringify(params ?? {});
    const [epoch, setEpoch] = useState(0);

    useEffect(() => subscribe((keys) => {
      const mine = `${resource}|`;
      const suffix = `|${paramsKey}`;
      if (keys.includes('*') || keys.some((key) => key.startsWith(mine) && key.endsWith(suffix))) {
        setEpoch((value) => value + 1);
      }
    }), [resource, paramsKey]);

    // Subscriber signal intentionally ignored: dedupe/abort are store-owned.
    const loader = useCallback(
      () => fetchEntry(resource, JSON.parse(paramsKey)),
      [resource, paramsKey],
    );
    const query = useAsync(loader, [paramsKey, epoch], { enabled });

    // Owner boundary (the one place retained data is masked): track which
    // owner the retained data / error belong to, advancing only on an
    // observed loading true->false transition (the epoch-bump render still
    // shows loading=false from the previous run, so a naive settle check
    // would unmask one commit too early). Until a run for the current
    // owner settles, previous-owner data never renders; a failed current-
    // owner run shows its error with data masked, while a same-owner
    // failed reload keeps its data (owner ids match).
    const [dataOwnerId, setDataOwnerId] = useState(ownerId);
    const [errorOwnerId, setErrorOwnerId] = useState(ownerId);
    const wasLoadingRef = useRef(query.loading);
    useEffect(() => {
      const wasLoading = wasLoadingRef.current;
      wasLoadingRef.current = query.loading;
      if (wasLoading && !query.loading) {
        setErrorOwnerId(ownerId);
        if (!query.error) setDataOwnerId(ownerId);
      }
    }, [query.loading]);

    // Reload-through-resource: invalidating own key refetches every
    // subscriber of it (layout included) with one deduped fetch.
    const reload = useCallback(
      () => invalidate(resource, JSON.parse(paramsKey)),
      [resource, paramsKey],
    );
    return {
      loading: query.loading,
      data: dataOwnerId === ownerId ? query.data : null,
      error: errorOwnerId === ownerId ? query.error : null,
      meta: dataOwnerId === ownerId ? query.meta : undefined,
      reload,
    };
  }

  const useWallet = ({ enabled = true } = {}) => useEntry('wallet', undefined, { enabled });
  const useRentals = (params = { page: 1, page_size: 20 }, { enabled = true } = {}) => useEntry('rentals', params, { enabled });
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
    'rental-created': ['rentals', 'wallet'],
    'rental-cancelled': ['rentals', 'wallet'],
    'rental-expired': ['rentals', 'wallet'],
    'wallet-topped-up': ['wallet', 'walletTransactions'],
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
    useRentals,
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
  rentals: (params, { signal }) => api.getRentals(params, { signal }),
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
export const useRentals = customerResources.useRentals;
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
export const invalidateWalletTransactions = customerResources.invalidateWalletTransactions;
export const invalidateRentalDetail = customerResources.invalidateRentalDetail;
export const invalidateInvoice = customerResources.invalidateInvoice;
export const invalidateReview = customerResources.invalidateReview;
export const invalidateTickets = customerResources.invalidateTickets;
export const invalidateTicketDetail = customerResources.invalidateTicketDetail;
export const invalidateTicketAttachments = customerResources.invalidateTicketAttachments;
export const invalidateForEvent = customerResources.invalidateForEvent;
