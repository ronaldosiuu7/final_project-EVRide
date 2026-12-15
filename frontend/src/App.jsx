import React, { Suspense, lazy, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { GuestOnlyRoute, RequireRole } from './integrations/authBridge.jsx';
import { LoadingState } from './components/ui/index.js';
import AdminLayout from './layouts/AdminLayout.jsx';
import { AuthProvider as PortalAuthProvider, isCustomer } from './lib/auth.jsx';
import { ThemeProvider } from './lib/theme.jsx';
import NoticeToast from './lib/NoticeToast.jsx';
import RoleGuard from './lib/RoleGuard.jsx';
import StatusPage from './lib/StatusPage.jsx';
import AuthModal from './features/landing/AuthModal.jsx';
import { CustomerShellSkeleton } from './features/customer/CustomerShellSkeleton.jsx';
import ForbiddenPage from './features/auth/ForbiddenPage.jsx';
import NotFoundPage from './features/auth/NotFoundPage.jsx';

const LoginPage = lazy(() => import('./features/auth/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./features/auth/RegisterPage.jsx'));

// Khu vực khách hàng (#15, PR #51): landing + /app portal + TNGo map dùng lib/auth & ThemeProvider riêng.
// Các trang customer phía develop (#41/#42) vẫn còn trong repo nhưng không còn được route tới.
const LandingPage = lazy(() => import('./features/landing/LandingPage.jsx'));
const StationExplorerPage = lazy(() => import('./features/map/StationExplorerPage.jsx'));
const CustomerLayout = lazy(() => import('./features/customer/CustomerLayout.jsx'));
const CustomerOverview = lazy(() => import('./features/customer/OverviewPage.jsx').then((m) => ({ default: m.CustomerOverview })));
const RentalsPage = lazy(() => import('./features/customer/RentalsPage.jsx'));
const WalletPage = lazy(() => import('./features/customer/WalletPage.jsx'));
const HistoryPage = lazy(() => import('./features/customer/HistoryPage.jsx'));
const ProfilePage = lazy(() => import('./features/customer/ProfilePage.jsx'));
const StationMapPage = lazy(() => import('./features/customer/StationMapPage.jsx'));
const SupportPage = lazy(() => import('./features/customer/SupportPage.jsx'));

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

const PORTAL_NOT_FOUND = (
  <StatusPage
    code="404"
    title="Không tìm thấy trang"
    text="Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển."
  />
);

function PortalShell() {
  useEffect(() => () => {
    const root = document.documentElement;
    delete root.dataset.theme;
    root.style.colorScheme = '';
    root.style.background = '';
  }, []);

  return (
    <ThemeProvider>
      <PortalAuthProvider>
        <Outlet />
        <AuthModal />
        <NoticeToast />
      </PortalAuthProvider>
    </ThemeProvider>
  );
}

export default function App() {
  return (
    <Routes>
      {/* Trang xác thực công khai */}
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

      {/* Trang thông báo quyền truy cập & đường dẫn */}
      <Route path="/403" element={<ForbiddenPage />} />
      <Route path="/404" element={<NotFoundPage />} />

      {/* Khu vực khách hàng (#15, PR #51): landing công khai, bản đồ TNGo và cổng /app/*.
          Các route này dùng PortalAuthProvider (lib/auth) + ThemeProvider riêng, không dùng authBridge phía trên. */}
      <Route element={<PortalShell />}>
        <Route
          path="/"
          element={(
            <LazyRoute>
              <LandingPage />
            </LazyRoute>
          )}
        />
        <Route
          path="/map"
          element={(
            <LazyRoute>
              <StationExplorerPage />
            </LazyRoute>
          )}
        />
        <Route
          path="/app"
          element={(
            <RoleGuard
              allow={isCustomer}
              forbiddenMessage="Tài khoản của bạn không có quyền truy cập khu vực khách hàng."
              anonymousAction="login"
              loginMessage="Vui lòng đăng nhập tài khoản CUSTOMER để tiếp tục vào khu vực này."
              loginSuccess="Đăng nhập thành công. Đang đưa bạn vào trang đã yêu cầu."
              returnToPrefix="/app"
              restoringFallback={<CustomerShellSkeleton />}
            >
              <LazyRoute>
                <CustomerLayout />
              </LazyRoute>
            </RoleGuard>
          )}
        >
          <Route index element={<LazyRoute><CustomerOverview /></LazyRoute>} />
          <Route path="overview" element={<Navigate to="/app" replace />} />
          <Route path="rentals" element={<LazyRoute><RentalsPage /></LazyRoute>} />
          <Route path="rental" element={<Navigate to="/app/rentals" replace />} />
          <Route path="ride" element={<Navigate to="/app/rentals" replace />} />
          <Route path="wallet" element={<LazyRoute><WalletPage /></LazyRoute>} />
          <Route path="history" element={<LazyRoute><HistoryPage /></LazyRoute>} />
          <Route path="profile" element={<LazyRoute><ProfilePage /></LazyRoute>} />
          <Route path="map" element={<LazyRoute><StationMapPage /></LazyRoute>} />
          <Route path="support" element={<LazyRoute><SupportPage /></LazyRoute>} />
          <Route path="*" element={PORTAL_NOT_FOUND} />
        </Route>
      </Route>

      {/* Khu vực vận hành STAFF/MANAGER (#16 — giữ nguyên toàn bộ cấu trúc định tuyến) */}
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
    </Routes>
  );
}
