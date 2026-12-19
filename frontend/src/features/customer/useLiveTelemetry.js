import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { throwIfAborted } from '../../lib/fetchHelpers.js';
import { phaseForStatus } from './rentalLifecycle.js';
import { trailDistanceMeters } from '../map/mapUtils.js';

const HISTORY_PAGE_SIZE = 100;

// Points may arrive out of order, so a changed total can shift every page.
async function loadGpsHistory(rentalId, cache, signal) {
  const points = [];
  for (let page = 1; ; page += 1) {
    const { data, meta } = await api.getGpsHistory(rentalId, { page, page_size: HISTORY_PAGE_SIZE }, { signal });
    throwIfAborted(signal);
    if (page === 1 && cache.current?.rentalId === rentalId && meta?.total === cache.current.points.length) {
      return cache.current.points;
    }
    points.push(...data);
    if (data.length < HISTORY_PAGE_SIZE || !(points.length < meta?.total)) break;
  }
  cache.current = { rentalId, points };
  return points;
}

// Live-trip telemetry owner: GPS latest + trail for a rolling rental.
// Freshness policy lives here (and only here): while the trip is rolling a
// 15s tick re-runs both reads, so position/distance can never freeze at
// mount for the whole trip. GPS deliberately stays out of the
// customerResources cache (per-mount freshness — see that module), so this
// hook is the polling counterpart of that exclusion.
export function useLiveTelemetry(rental, { fallbackPosition = null } = {}) {
  const rolling = phaseForStatus(rental?.status) === 'rolling';
  const rentalId = rental?.id ?? null;
  const [tick, setTick] = useState(0);
  const historyCacheRef = useRef(null);

  useEffect(() => {
    if (!rolling) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 15000);
    return () => clearInterval(timer);
  }, [rolling]);

  const enabled = rolling && Boolean(rentalId);
  const latestQuery = useAsync(
    ({ signal }) => api.getGpsLatest(rentalId, { signal }),
    [rentalId, tick],
    { enabled },
  );
  const historyQuery = useAsync(
    ({ signal }) => loadGpsHistory(rentalId, historyCacheRef, signal),
    [rentalId, tick],
    { enabled },
  );

  const gpsPoint = latestQuery.data?.point ?? null;
  const currentPosition = gpsPoint && Number.isFinite(Number(gpsPoint.latitude)) && Number.isFinite(Number(gpsPoint.longitude))
    ? [Number(gpsPoint.latitude), Number(gpsPoint.longitude)]
    : fallbackPosition;
  const gpsDistanceMeters = useMemo(
    () => trailDistanceMeters(historyQuery.data),
    [historyQuery.data],
  );

  return { gpsPoint, currentPosition, gpsDistanceMeters };
}
