import React, { useCallback, useState } from 'react';
import '../../styles/landing.css';
import { useReveal } from '../../lib/hooks.js';
import Navbar from './Navbar.jsx';
import Hero from './Hero.jsx';
import { StationsExplorer } from './StationsSection.jsx';
import StationDrawer from './StationDrawer.jsx';
import VehiclesSection from './VehiclesSection.jsx';
import { FaqSection, HowSection, LandingClosingFooter, PricingSection, PromotionsSection, ValueSection } from './ContentSections.jsx';
import { useLandingVehicles } from './useLandingVehicles.js';

export default function LandingPage() {
  const [stationId, setStationId] = useState(null);
  const {
    vehiclesState,
    catalogStations,
    stationNames,
    priceRange,
    reloadVehicles,
  } = useLandingVehicles();

  useReveal();

  const closeStation = useCallback(() => setStationId(null), []);

  return (
    <div className="landing">
      <a className="skip-link" href="#main">Chuyển đến nội dung chính</a>
      <Navbar />
      <main id="main">
        <Hero priceRange={priceRange} />
        <StationsExplorer onOpenStation={setStationId} />
        <VehiclesSection
          state={vehiclesState}
          stationNames={stationNames}
          onRetry={reloadVehicles}
        />
        <HowSection stations={catalogStations} vehicles={vehiclesState.data} stationNames={stationNames} />
        <PricingSection
          vehicles={vehiclesState.data}
          loading={vehiclesState.loading}
          error={vehiclesState.error}
          onRetry={reloadVehicles}
        />
        <ValueSection />
        <PromotionsSection />
        <FaqSection />
      </main>
      <LandingClosingFooter />
      <StationDrawer stationId={stationId} onClose={closeStation} />
    </div>
  );
}
