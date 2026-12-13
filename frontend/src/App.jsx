import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, isCustomer, isStaffOrManager } from './lib/auth.jsx';
import { ThemeProvider } from './lib/theme.jsx';
import NoticeToast from './lib/NoticeToast.jsx';
import RoleGuard from './lib/RoleGuard.jsx';
import StatusPage from './lib/StatusPage.jsx';
import { Icon } from './lib/icons.jsx';
import LandingPage from './features/landing/LandingPage.jsx';
import AuthModal from './features/landing/AuthModal.jsx';
import { CustomerShellSkeleton } from './features/customer/CustomerShellSkeleton.jsx';

// Route-split surfaces: customer, map and admin load (JS + their CSS) only
// on their routes. Landing + auth modal stay eager — every route's guard
// can open the modal, and the landing is the entry route.
const CustomerLayout = lazy(() => import('./features/customer/CustomerLayout.jsx'));
const CustomerOverview = lazy(() => import('./features/customer/OverviewPage.jsx').then((m) => ({ default: m.CustomerOverview })));
const ProfilePage = lazy(() => import('./features/customer/ProfilePage.jsx'));
const RentalsPage = lazy(() => import('./features/customer/RentalsPage.jsx'));
const WalletPage = lazy(() => import('./features/customer/WalletPage.jsx'));
const HistoryPage = lazy(() => import('./features/customer/HistoryPage.jsx'));
const SupportPage = lazy(() => import('./features/customer/SupportPage.jsx'));
const StationMapPage = lazy(() => import('./features/customer/StationMapPage.jsx'));
const StationExplorerPage = lazy(() => import('./features/map/StationExplorerPage.jsx'));
const AdminLayout = lazy(() => import('./layouts/AdminLayout.jsx'));
const AdminDashboard = lazy(() => import('./features/admin/AdminDashboard.jsx'));
const AdminVehicleList = lazy(() => import('./features/admin/AdminVehicleList.jsx'));
const AdminStationList = lazy(() => import('./features/admin/AdminStationList.jsx'));

function RouteFallback() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-spinner"><Icon name="refresh" size={24} /></span>
      <p>Đang tải trang…</p>
    </div>
  );
}

function LazyRoute({ children }) {
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>;
}

const NOT_FOUND = <StatusPage code="404" title="Không tìm thấy trang" text="Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển." />;

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/map" element={<LazyRoute><StationExplorerPage /></LazyRoute>} />

            <Route path="/app" element={(
              <RoleGuard
                allow={isCustomer}
                forbiddenMessage="Tài khoản của bạn không có quyền truy cập khu vực khách hàng."
                anonymousAction="login"
                loginMessage="Vui lòng đăng nhập tài khoản CUSTOMER để tiếp tục vào khu vực này."
                loginSuccess="Đăng nhập thành công. Đang đưa bạn vào trang đã yêu cầu."
                returnToPrefix="/app"
                restoringFallback={<CustomerShellSkeleton />}
              ><LazyRoute><CustomerLayout /></LazyRoute></RoleGuard>
            )}>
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
              <Route path="*" element={NOT_FOUND} />
            </Route>

            <Route path="/admin" element={(
              <RoleGuard
                allow={isStaffOrManager}
                forbiddenMessage="Tài khoản của bạn không có quyền truy cập khu vực quản trị."
                anonymousAction="login"
                loginMessage="Vui lòng đăng nhập tài khoản STAFF/MANAGER để tiếp tục vào khu vực quản trị."
                loginSuccess="Đăng nhập thành công. Đang đưa bạn vào trang quản trị đã yêu cầu."
                returnToPrefix="/admin"
                forbiddenTo="/admin/403"
                restoringFallback={<RouteFallback />}
              ><LazyRoute><AdminLayout /></LazyRoute></RoleGuard>
            )}>
              <Route index element={<LazyRoute><AdminDashboard /></LazyRoute>} />
              <Route path="vehicles" element={<LazyRoute><AdminVehicleList /></LazyRoute>} />
              <Route path="stations" element={<LazyRoute><AdminStationList /></LazyRoute>} />
              <Route path="*" element={NOT_FOUND} />
            </Route>

            {/* 403 pages live OUTSIDE the guards: a forbidden user must be able
                to render them (inside the guarded subtree the guard returns
                null and the page would be blank). */}
            <Route path="/admin/403" element={<StatusPage code="403" title="Không có quyền truy cập" text="Tài khoản của bạn không đủ quyền để mở khu vực quản trị của EVRide." />} />
            <Route path="/403" element={<StatusPage code="403" title="Không có quyền truy cập" text="Tài khoản của bạn không đủ quyền để mở khu vực khách hàng của EVRide." />} />
            <Route path="*" element={NOT_FOUND} />
          </Routes>
          <AuthModal />
          <NoticeToast />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
