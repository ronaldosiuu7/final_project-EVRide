import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './lib/auth.jsx';
import NoticeToast from './lib/NoticeToast.jsx';
import LandingPage from './features/landing/LandingPage.jsx';
import AuthModal from './features/landing/AuthModal.jsx';
import CustomerGuard from './features/customer/CustomerGuard.jsx';
import CustomerLayout from './features/customer/CustomerLayout.jsx';
import { CustomerOverview } from './features/customer/CustomerPages.jsx';
import ProfilePage from './features/customer/ProfilePage.jsx';
import RentalsPage from './features/customer/RentalsPage.jsx';
import WalletPage from './features/customer/WalletPage.jsx';
import HistoryPage from './features/customer/HistoryPage.jsx';
import SupportPage from './features/customer/SupportPage.jsx';
import StationExplorerPage from './features/map/StationExplorerPage.jsx';
import ForbiddenPage from './features/customer/ForbiddenPage.jsx';
import NotFoundPage from './features/customer/NotFoundPage.jsx';
import './styles/customer.css';
import AdminGuard from './features/admin/AdminGuard.jsx';
import AdminLayout from './layouts/AdminLayout';
import AdminDashboard from './features/admin/AdminDashboard';
import AdminVehicleList from './features/vehicles/AdminVehicleList';
import AdminStationList from './features/stations/AdminStationList';

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/map" element={<StationExplorerPage />} />
      <Route path="/app" element={<CustomerGuard><CustomerLayout /></CustomerGuard>}>
        <Route index element={<CustomerOverview />} />
        <Route path="rentals" element={<RentalsPage />} />
        <Route path="wallet" element={<WalletPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="map" element={<StationExplorerPage />} />
        <Route path="support" element={<SupportPage />} />
      </Route>
      <Route path="/403" element={<ForbiddenPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/admin" element={<AdminGuard><AdminLayout /></AdminGuard>}>
            <Route index element={<AdminDashboard />} />
            <Route path="vehicles" element={<AdminVehicleList />} />
            <Route path="stations" element={<AdminStationList />} />
          </Route>
          <Route path="*" element={<AppRoutes />} />
        </Routes>
        <AuthModal />
        <NoticeToast />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
