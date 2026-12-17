import React, { Suspense, lazy, useEffect } from 'react';
import { Outlet, Route, Routes } from 'react-router-dom';
import { AuthProvider, GuestOnlyRoute, RequireRole } from './integrations/authBridge.jsx';
import {
  installPortalSessionBridge,
  reconcileStoredSessionMetadata,
} from './integrations/portalSessionBridge.js';
import { LoadingState } from './components/ui/index.js';
import AdminLayout from './layouts/AdminLayout.jsx';
import { AuthProvider as PortalAuthProvider } from './lib/auth.jsx';
import CustomerGuard from './features/customer/CustomerGuard.jsx';
import PortalLayout from './features/customer/CustomerLayout.jsx';
import ForbiddenPage from './features/auth/ForbiddenPage.jsx';
import NotFoundPage from './features/auth/NotFoundPage.jsx';

const LoginPage = lazy(() => import('./features/auth/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./features/auth/RegisterPage.jsx'));

// Khu vực khách hàng (#15, PR #44): landing công khai, bản đồ TNGo và cổng /app/*.
const LandingPage = lazy(() => import('./features/landing/LandingPage.jsx'));
const StationExplorerPage = lazy(() => import('./features/map/StationExplorerPage.jsx'));
const PortalOverviewPage = lazy(() =>
  import('./features/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerOverview }))
);
const PortalRentalsPage = lazy(() => import('./features/customer/RentalsPage.jsx'));
const PortalWalletPage = lazy(() => import('./features/customer/WalletPage.jsx'));
const PortalHistoryPage = lazy(() => import('./features/customer/HistoryPage.jsx'));
const PortalProfilePage = lazy(() => import('./features/customer/ProfilePage.jsx'));
const PortalSupportPage = lazy(() => import('./features/customer/SupportPage.jsx'));

// Tách bundle theo từng màn hình khu vực vận hành (#16 — giữ nguyên toàn bộ route).
const AdminDashboard = lazy(() => import('./features/admin/AdminDashboard'));
const RevenueReportPage = lazy(() => import('./features/analytics/RevenueReportPage'));
const OperationalAnalyticsPage = lazy(() => import('./features/analytics/OperationalAnalyticsPage'));
const AdminVehicleList = lazy(() => import('./features/vehicles/AdminVehicleList'));
const VehicleDetailPage = lazy(() => import('./features/vehicles/VehicleDetailPage'));
const AdminStationList = lazy(() => import('./features/stations/AdminStationList'));
const AdminPriceList = lazy(() => import('./features/prices/AdminPriceList'));
const AdminUserList = lazy(() => import('./features/users/AdminUserList'));
const UserDetailPage = lazy(() => import('./features/users/UserDetailPage'));
const AdminTopupList = lazy(() => import('./features/topups/AdminTopupList'));
const AdminDocumentVerifyPage = lazy(() => import('./features/documents/AdminDocumentVerifyPage'));
const AdminPromotionList = lazy(() => import('./features/promotions/AdminPromotionList'));
const AdminRentalList = lazy(() => import('./features/rentals/AdminRentalList'));
const RentalDetailPage = lazy(() => import('./features/rentals/RentalDetailPage'));
const AdminCheckInList = lazy(() => import('./features/checkins/AdminCheckInList'));
const AdminTicketList = lazy(() => import('./features/tickets/AdminTicketList'));
const TicketDetailPage = lazy(() => import('./features/tickets/TicketDetailPage'));
const AdminMaintenanceList = lazy(() => import('./features/maintenance/AdminMaintenanceList'));
const AdminIncidentList = lazy(() => import('./features/incidents/AdminIncidentList'));
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage'));

function LazyRoute({ children }) {
  return <Suspense fallback={<LoadingState message="Đang tải màn hình..." />}>{children}</Suspense>;
}

function PortalShell() {
  return (
    <PortalAuthProvider>
      <Outlet />
    </PortalAuthProvider>
  );
}

function OpsShell() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}

export default function App() {
  reconcileStoredSessionMetadata();

  useEffect(() => installPortalSessionBridge(), []);

  return (
    <Routes>
      {/* Khu vực khách hàng (#15): dùng chung một PortalAuthProvider duy nhất */}
      <Route element={<PortalShell />}>
        <Route
          path="/"
          element={
            <LazyRoute>
              <LandingPage />
            </LazyRoute>
          }
        />
        <Route
          path="/map"
          element={
            <LazyRoute>
              <StationExplorerPage />
            </LazyRoute>
          }
        />
        <Route
          path="/app"
          element={
            <CustomerGuard>
              <PortalLayout />
            </CustomerGuard>
          }
        >
          <Route index element={<LazyRoute><PortalOverviewPage /></LazyRoute>} />
          <Route path="rentals" element={<LazyRoute><PortalRentalsPage /></LazyRoute>} />
          <Route path="wallet" element={<LazyRoute><PortalWalletPage /></LazyRoute>} />
          <Route path="history" element={<LazyRoute><PortalHistoryPage /></LazyRoute>} />
          <Route path="profile" element={<LazyRoute><PortalProfilePage /></LazyRoute>} />
          <Route path="map" element={<LazyRoute><StationExplorerPage /></LazyRoute>} />
          <Route path="support" element={<LazyRoute><PortalSupportPage /></LazyRoute>} />
        </Route>
      </Route>

      {/* Khu vực xác thực tập trung & vận hành STAFF/MANAGER (#16) */}
      <Route element={<OpsShell />}>
        <Route
          path="/login"
          element={
            <GuestOnlyRoute>
              <LazyRoute>
                <LoginPage />
              </LazyRoute>
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnlyRoute>
              <LazyRoute>
                <RegisterPage />
              </LazyRoute>
            </GuestOnlyRoute>
          }
        />

        <Route path="/403" element={<ForbiddenPage />} />
        <Route path="/404" element={<NotFoundPage />} />

        <Route
          path="/admin"
          element={
            <RequireRole allowedRoles={['STAFF', 'MANAGER']}>
              <AdminLayout />
            </RequireRole>
          }
        >
          <Route index element={<LazyRoute><AdminDashboard /></LazyRoute>} />
          <Route path="reports" element={<LazyRoute><RevenueReportPage /></LazyRoute>} />
          <Route path="reports/operations" element={<LazyRoute><OperationalAnalyticsPage /></LazyRoute>} />
          <Route path="vehicles" element={<LazyRoute><AdminVehicleList /></LazyRoute>} />
          <Route path="vehicles/:vehicleId" element={<LazyRoute><VehicleDetailPage /></LazyRoute>} />
          <Route path="stations" element={<LazyRoute><AdminStationList /></LazyRoute>} />
          <Route path="prices" element={<LazyRoute><AdminPriceList /></LazyRoute>} />
          <Route path="rentals" element={<LazyRoute><AdminRentalList /></LazyRoute>} />
          <Route path="rentals/:rentalId" element={<LazyRoute><RentalDetailPage /></LazyRoute>} />
          <Route path="check-ins" element={<LazyRoute><AdminCheckInList /></LazyRoute>} />
          <Route path="tickets" element={<LazyRoute><AdminTicketList /></LazyRoute>} />
          <Route path="tickets/:ticketId" element={<LazyRoute><TicketDetailPage /></LazyRoute>} />
          <Route path="maintenance" element={<LazyRoute><AdminMaintenanceList /></LazyRoute>} />
          <Route path="incidents" element={<LazyRoute><AdminIncidentList /></LazyRoute>} />
          <Route path="incidents/:incidentId" element={<LazyRoute><IncidentDetailPage /></LazyRoute>} />
          <Route path="users" element={<LazyRoute><AdminUserList /></LazyRoute>} />
          <Route path="users/:userId" element={<LazyRoute><UserDetailPage /></LazyRoute>} />
          <Route path="topups" element={<LazyRoute><AdminTopupList /></LazyRoute>} />
          <Route path="documents" element={<LazyRoute><AdminDocumentVerifyPage /></LazyRoute>} />
          <Route
            path="promotions"
            element={
              <RequireRole allowedRoles={['MANAGER']}>
                <LazyRoute>
                  <AdminPromotionList />
                </LazyRoute>
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
