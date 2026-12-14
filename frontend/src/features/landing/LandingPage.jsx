import React, { useCallback, useEffect, useMemo, useState } from 'react';
import '../../styles/landing.css';
import { api } from '../../lib/api.js';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { useReveal } from '../../lib/hooks.js';
import AuthModal from './AuthModal.jsx';
import Navbar from './Navbar.jsx';
import Hero from './Hero.jsx';
import QuickFinder from './QuickFinder.jsx';
import StationsSection from './StationsSection.jsx';
import StationDrawer from './StationDrawer.jsx';
import VehiclesSection from './VehiclesSection.jsx';
import { FaqSection, Footer, HowSection, PricingSection, PromotionsSection } from './ContentSections.jsx';

function readFilters() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    model: params.get('model') || '',
    has_available_vehicles: params.get('available') === '1',
    has_return_space: params.get('return') === '1',
  };
}

export default function LandingPage() {
  const [filters, setFilters] = useState(readFilters);
  const [stationCatalog, setStationCatalog] = useState({ loading: true, data: [], meta: {}, error: null });
  const [stationsState, setStationsState] = useState({ loading: true, data: [], meta: {}, error: null });
  const [vehiclesState, setVehiclesState] = useState({ loading: true, data: [], error: null });
  const [stationId, setStationId] = useState(null);
  const [stationsReload, setStationsReload] = useState(0);
  const [vehiclesReload, setVehiclesReload] = useState(0);
  const { notice, clearNotice } = useAuth();

  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.model) params.set('model', filters.model);
    if (filters.has_available_vehicles) params.set('available', '1');
    if (filters.has_return_space) params.set('return', '1');
    const search = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
  }, [filterKey]);

  useEffect(() => {
    const controller = new AbortController();
    setStationCatalog((current) => ({ ...current, loading: true, error: null }));
    api.stations({ page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data, meta }) => setStationCatalog({ loading: false, data: data || [], meta: meta || {}, error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setStationCatalog({ loading: false, data: [], meta: {}, error }); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setStationsState((current) => ({ ...current, loading: true, error: null }));
    api.stations({
      q: filters.q || undefined,
      model: filters.model || undefined,
      has_available_vehicles: filters.has_available_vehicles ? true : undefined,
      has_return_space: filters.has_return_space ? true : undefined,
      page: 1,
      page_size: 20,
    }, { signal: controller.signal })
      .then(({ data, meta }) => setStationsState({ loading: false, data: data || [], meta: meta || {}, error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setStationsState({ loading: false, data: [], meta: {}, error }); });
    return () => controller.abort();
  }, [filterKey, stationsReload]);

  useEffect(() => {
    const controller = new AbortController();
    setVehiclesState((current) => ({ ...current, loading: true, error: null }));
    api.vehicles({ page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data }) => setVehiclesState({ loading: false, data: data || [], error: null }))
      .catch((error) => { if (error?.name !== 'AbortError') setVehiclesState({ loading: false, data: [], error }); });
    return () => controller.abort();
  }, [vehiclesReload]);

  useReveal();

  const closeStation = useCallback(() => setStationId(null), []);

  const stationNames = useMemo(() => Object.fromEntries(
    stationCatalog.data.map((station) => [station.id, station.name]),
  ), [stationCatalog.data]);

  const models = useMemo(() => Array.from(new Set(
    vehiclesState.data.map((vehicle) => vehicle.model).filter(Boolean),
  )).sort(), [vehiclesState.data]);

  const stationCount = stationCatalog.loading || stationCatalog.error
    ? undefined
    : (stationCatalog.meta.total ?? stationCatalog.data.length);

  const vehicleCount = vehiclesState.loading || vehiclesState.error
    ? undefined
    : vehiclesState.data.filter((vehicle) => vehicle.status === 'AVAILABLE').length;

  const scrollToStations = () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('stations')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Chuyển đến nội dung chính</a>
      <Navbar />
      <main id="main">
        <Hero stationCount={stationCount} vehicleCount={vehicleCount} />
        <QuickFinder
          filters={filters}
          onChange={setFilters}
          onSearch={scrollToStations}
          models={models}
          loading={stationsState.loading}
        />
        <StationsSection
          state={stationsState}
          total={stationsState.meta.total}
          onOpen={setStationId}
          onRetry={() => setStationsReload((value) => value + 1)}
        />
        <VehiclesSection
          state={vehiclesState}
          stationNames={stationNames}
          onRetry={() => setVehiclesReload((value) => value + 1)}
        />
        <HowSection />
        <PricingSection vehicles={vehiclesState.data} />
        <PromotionsSection />
        <FaqSection />
      </main>
      <Footer />
      <AuthModal />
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
