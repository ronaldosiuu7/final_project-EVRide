import { useEffect, useMemo, useState } from 'react';
import { registerPrivateCacheCleaner } from '../integrations/authSession.js';
import { getUser, listUsers } from '../services/accountsApi.js';
import { buildIdMap } from '../utils/entityDisplay.js';
import { isPositiveIdString } from '../utils/validation.js';
import useApiQuery from './useApiQuery.js';

const resolvedUsersCache = new Map();
const failedUsersCache = new Set();

registerPrivateCacheCleaner(() => {
  resolvedUsersCache.clear();
  failedUsersCache.clear();
});

export default function useUserLookupMap(referencedIds = [], { role } = {}) {
  const [cacheRevision, setCacheRevision] = useState(0);

  const baseQuery = useApiQuery(
    ({ signal }) =>
      listUsers(
        {
          ...(role ? { role } : {}),
          page: 1,
          page_size: 100,
        },
        { signal }
      ),
    [role]
  );

  const baseMap = useMemo(() => buildIdMap(baseQuery.data || []), [baseQuery.data]);

  const normalizedMissingIds = useMemo(() => {
    const unique = new Set();
    for (const rawId of Array.isArray(referencedIds) ? referencedIds : []) {
      const strId = rawId == null ? '' : String(rawId).trim();
      if (!isPositiveIdString(strId)) continue;
      if (baseMap.has(strId)) continue;
      if (resolvedUsersCache.has(strId) || failedUsersCache.has(strId)) continue;
      unique.add(strId);
    }
    return Array.from(unique).sort();
  }, [referencedIds, baseMap, cacheRevision]);

  const missingSignature = normalizedMissingIds.join(',');

  useEffect(() => {
    if (!missingSignature) return undefined;
    const idsToFetch = missingSignature.split(',').filter(Boolean);
    const controller = new AbortController();
    let active = true;

    Promise.allSettled(
      idsToFetch.map((id) => getUser(id, { signal: controller.signal }))
    ).then((results) => {
      if (!active || controller.signal.aborted) return;
      let changed = false;
      results.forEach((res, idx) => {
        const id = idsToFetch[idx];
        if (res.status === 'fulfilled' && res.value?.data) {
          resolvedUsersCache.set(id, res.value.data);
          changed = true;
        } else if (res.status === 'rejected' && res.reason?.name !== 'AbortError') {
          failedUsersCache.add(id);
          changed = true;
        }
      });
      if (changed) {
        setCacheRevision((v) => v + 1);
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [missingSignature]);

  const userMap = useMemo(() => {
    const combined = new Map(baseMap);
    for (const [id, user] of resolvedUsersCache.entries()) {
      if (!combined.has(id)) {
        combined.set(id, user);
      }
    }
    return combined;
  }, [baseMap, cacheRevision]);

  return {
    userMap,
    loading: baseQuery.loading,
    error: baseQuery.error,
    reload: baseQuery.reload,
  };
}
