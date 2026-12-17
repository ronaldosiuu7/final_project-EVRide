import React, { useCallback, useState } from 'react';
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
import { StationsExplorer } from './StationsSection.jsx';
import StationDrawer from './StationDrawer.jsx';
import VehiclesSection from './VehiclesSection.jsx';
import { HowSection } from './HowSection.jsx';
import { ValueSection } from './ValueSection.jsx';
import { LandingClosingFooter } from './ClosingFooter.jsx';
import { PricingSection } from './PricingSection.jsx';
import { PromotionsSection } from './PromotionsSection.jsx';
import { FaqSection } from './FaqSection.jsx';
import { useLandingCatalog } from '../catalog/useCatalog.js';

export default function LandingPage() {
  const [stationId, setStationId] = useState(null);
  // Navbar search lifts its submitted query here (prop state — the window
  // CustomEvent bus between Navbar and StationsExplorer is gone).
  const [stationSearch, setStationSearch] = useState({ q: '', nonce: 0 });
  const handleSearch = useCallback((q) => setStationSearch((s) => ({ q, nonce: s.nonce + 1 })), []);
  const {
    vehiclesQuery,
    catalogStations,
    stationNames,
    reloadVehicles,
  } = useLandingCatalog();

  useReveal();

  const closeStation = useCallback(() => setStationId(null), []);

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Chuyển đến nội dung chính</a>
      <Navbar onSearch={handleSearch} />
      <main id="main">
        <Hero />
        <StationsExplorer onOpenStation={setStationId} search={stationSearch} />
        <VehiclesSection
          query={vehiclesQuery}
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
