import React, { useCallback, useEffect, useMemo, useState } from 'react';
import '../../styles/landing.css';
import { useAsync } from '../../lib/useAsync.js';
import { fetchAllStations, fetchAllVehicles, fetchStationPage, resolveStationNames, stationNameMap } from '../catalog/stationCatalog.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { useReveal } from '../../lib/hooks.js';
import Navbar from './Navbar.jsx';
import Hero from './Hero.jsx';
import QuickFinder from './QuickFinder.jsx';
import StationsSection from './StationsSection.jsx';
import StationDrawer from './StationDrawer.jsx';
import VehiclesSection from './VehiclesSection.jsx';
import { ClosingCta, FaqSection, Footer, HowSection, PricingSection, PromotionsSection, ValueSection } from './ContentSections.jsx';

function readFilters() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    has_available_vehicles: params.get('available') === '1',
    has_return_space: params.get('return') === '1',
  };
}

export default function LandingPage() {
  const [filters, setFilters] = useState(readFilters);
  const [stationId, setStationId] = useState(null);
  const { notice, clearNotice } = useAuth();

  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.has_available_vehicles) params.set('available', '1');
    if (filters.has_return_space) params.set('return', '1');
    const search = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }, [filterKey]);

  const stationCatalogQuery = useAsync(({ signal }) => fetchAllStations({ signal }), []);
  const stationCatalog = {
    loading: stationCatalogQuery.loading,
    data: stationCatalogQuery.data ?? [],
    error: stationCatalogQuery.error,
  };
  const stationsQuery = useAsync(
    ({ signal }) => fetchStationPage({
      q: filters.q,
      hasAvailableVehicles: filters.has_available_vehicles,
      hasReturnSpace: filters.has_return_space,
      signal,
    }),
    [filterKey],
  );
  const stationsState = {
    loading: stationsQuery.loading,
    data: stationsQuery.data ?? [],
    meta: stationsQuery.meta ?? {},
    error: stationsQuery.error,
  };
  const vehiclesQuery = useAsync(
    ({ signal }) => fetchAllVehicles({ signal }),
    [],
  );
  const vehiclesState = {
    loading: vehiclesQuery.loading,
    data: vehiclesQuery.data ?? [],
    error: vehiclesQuery.error,
  };

  useReveal();

  const closeStation = useCallback(() => setStationId(null), []);

  const catalogStationNames = useMemo(
    () => stationNameMap(stationCatalog.data),
    [stationCatalog.data],
  );

  // Vehicle cards reference station ids that may fall outside the first catalog page.
  const missingStationIds = useMemo(() => {
    if (stationCatalog.loading || vehiclesState.loading) return [];
    return Array.from(new Set(
      vehiclesState.data.map((vehicle) => vehicle.current_station_id).filter(Boolean),
    )).filter((id) => !catalogStationNames[id]);
  }, [catalogStationNames, stationCatalog.loading, vehiclesState.data, vehiclesState.loading]);
  const missingStationKey = missingStationIds.join(',');
  const missingNamesQuery = useAsync(
    ({ signal }) => resolveStationNames(missingStationIds, { signal }),
    [missingStationKey],
    { enabled: missingStationIds.length > 0 },
  );
  const missingNamesQueryData = missingNamesQuery.data;

  const stationNames = useMemo(
    () => ({ ...(missingNamesQueryData ?? {}), ...catalogStationNames }),
    [catalogStationNames, missingNamesQueryData],
  );

  const priceRange = useMemo(() => {
    const source = vehiclesState.data.filter((vehicle) => vehicle.status === 'AVAILABLE');
    const pool = source.length ? source : vehiclesState.data;
    const prices = pool.map((vehicle) => Number(vehicle.first_30_minutes_price)).filter((n) => Number.isFinite(n) && n > 0);
    if (!prices.length) return null;
    return { min: Math.min(...prices), max: Math.max(...prices) };
  }, [vehiclesState.data]);

  const scrollToStations = () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('stations')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Chuyển đến nội dung chính</a>
      <Navbar />
      <main id="main">
        <Hero priceRange={priceRange} />
        <QuickFinder
          filters={filters}
          onChange={setFilters}
          onSearch={scrollToStations}
          loading={stationsState.loading}
        />
        <StationsSection
          state={stationsState}
          total={stationsState.meta.total}
          onOpen={setStationId}
          onRetry={() => stationsQuery.reload()}
        />
        <VehiclesSection
          state={vehiclesState}
          stationNames={stationNames}
          onRetry={() => vehiclesQuery.reload()}
        />
        <HowSection stations={stationCatalog.data} vehicles={vehiclesState.data} stationNames={stationNames} />
        <PricingSection
          vehicles={vehiclesState.data}
          loading={vehiclesState.loading}
          error={vehiclesState.error}
          onRetry={() => vehiclesQuery.reload()}
        />
        <ValueSection />
        <PromotionsSection />
        <FaqSection />
      </main>
      <ClosingCta />
      <Footer />
      <StationDrawer stationId={stationId} onClose={closeStation} />
      {notice && (
        <div className="toast" role="status" aria-live="polite">
          <span className="toast-icon"><Icon name="checkCircle" size={19} /></span>
          <span className="toast-text">{notice.text}</span>
          <button className="toast-close" type="button" onClick={clearNotice} aria-label="Đóng thông báo"><Icon name="close" size={17} /></button>
        </div>
      )}
    </div>
  );
}
