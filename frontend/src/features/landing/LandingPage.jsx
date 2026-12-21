import React, { useCallback, useEffect, useState } from 'react';
// Landing styles, split by section. Import order is cascade order —
// preserved from the former single landing.css.
import '../../styles/landing/landing-base.css';
import '../../styles/landing/landing-hero.css';
import '../../styles/landing/landing-cards.css';
import '../../styles/landing/landing-marquee.css';
import '../../styles/landing/landing-walkthrough.css';
import '../../styles/landing/landing-values.css';
import '../../styles/landing/landing-closing.css';
import '../../styles/landing/landing-pricing.css';
import '../../styles/landing/landing-promotions.css';
import '../../styles/landing/landing-faq.css';
import '../../styles/landing/landing-reveal.css';
import '../../styles/landing/landing-navbar.css';
import '../../styles/landing/landing-responsive.css';
import '../../styles/landing/landing-dark.css';
import { useReveal } from './useReveal.js';
import Navbar from './Navbar.jsx';
import Hero from './Hero.jsx';
import StationsSection from './StationsSection.jsx';
import StationDrawer from './StationDrawer.jsx';
import VehiclesSection from './VehiclesSection.jsx';
import { HowSection } from './HowSection.jsx';
import { ValueSection } from './ValueSection.jsx';
import { LandingClosingFooter } from './ClosingFooter.jsx';
import { PricingSection } from './PricingSection.jsx';
import { PromotionsSection } from './PromotionsSection.jsx';
import { FaqSection } from './FaqSection.jsx';
import { filterCatalog } from '../catalog/stationCatalog.js';
import { useLandingCatalog } from '../catalog/useCatalog.js';

export default function LandingPage() {
  const [stationId, setStationId] = useState(null);
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const {
    stationCatalogQuery,
    vehiclesQuery,
    catalogStations,
    stationNames,
    reloadVehicles,
  } = useLandingCatalog();

  const { stations, vehicles, target } = filterCatalog(catalogStations, vehiclesQuery.data ?? [], search);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (search) url.searchParams.set('q', search);
    else url.searchParams.delete('q');
    window.history.replaceState(window.history.state, '', url);
    if (!search) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(target)?.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth' });
  }, [search, target]);

  useReveal();

  const closeStation = useCallback(() => setStationId(null), []);

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Chuyển đến nội dung chính</a>
      <Navbar initialSearch={search} onSearch={setSearch} />
      <main id="main">
        <Hero />
        <StationsSection
          query={{ ...stationCatalogQuery, data: stations }}
          total={stations.length}
          search={search}
          onOpen={setStationId}
          onRetry={stationCatalogQuery.reload}
        />
        <VehiclesSection
          search={search}
          query={{ ...vehiclesQuery, data: vehicles }}
          stationNames={stationNames}
          onRetry={reloadVehicles}
        />
        <HowSection stations={catalogStations} vehicles={vehiclesQuery.data ?? []} stationNames={stationNames} />
        <PricingSection query={vehiclesQuery} onRetry={reloadVehicles} />
        <ValueSection />
        <PromotionsSection />
        <FaqSection />
      </main>
      <LandingClosingFooter />
      <StationDrawer stationId={stationId} onClose={closeStation} />
    </div>
  );
}
