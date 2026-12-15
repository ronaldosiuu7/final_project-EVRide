import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { phaseForStatus } from './rentalLifecycle.js';
import { trailDistanceMeters } from '../map/mapUtils.js';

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
    ({ signal }) => api.getGpsHistory(rentalId, { page: 1, page_size: 100 }, { signal }),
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
