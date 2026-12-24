import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { routerFuture } from './lib/routerFuture.js';
import { AuthProvider, isCustomer, isStaffOrManager, useAuth } from './lib/auth.jsx';
import { ThemeProvider } from './lib/theme.jsx';
import NoticeToast from './lib/NoticeToast.jsx';
import RoleGuard, { SessionSkeleton } from './lib/RoleGuard.jsx';
import StatusPage from './lib/StatusPage.jsx';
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
const RevenueReportPage = lazy(() => import('./features/analytics/RevenueReportPage.jsx'));
const OperationalAnalyticsPage = lazy(() => import('./features/analytics/OperationalAnalyticsPage.jsx'));
const AdminVehicleList = lazy(() => import('./features/admin/AdminVehicleList.jsx'));
const VehicleDetailPage = lazy(() => import('./features/vehicles/VehicleDetailPage.jsx'));
const AdminStationList = lazy(() => import('./features/admin/AdminStationList.jsx'));
const AdminPriceList = lazy(() => import('./features/prices/AdminPriceList.jsx'));
const AdminRentalList = lazy(() => import('./features/rentals/AdminRentalList.jsx'));
const RentalDetailPage = lazy(() => import('./features/rentals/RentalDetailPage.jsx'));
const AdminCheckInList = lazy(() => import('./features/checkins/AdminCheckInList.jsx'));
const AdminTicketList = lazy(() => import('./features/tickets/AdminTicketList.jsx'));
const TicketDetailPage = lazy(() => import('./features/tickets/TicketDetailPage.jsx'));
const AdminMaintenanceList = lazy(() => import('./features/maintenance/AdminMaintenanceList.jsx'));
const AdminIncidentList = lazy(() => import('./features/incidents/AdminIncidentList.jsx'));
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage.jsx'));
const AdminUserList = lazy(() => import('./features/users/AdminUserList.jsx'));
const UserDetailPage = lazy(() => import('./features/users/UserDetailPage.jsx'));
const AdminTopupList = lazy(() => import('./features/topups/AdminTopupList.jsx'));
const AdminDocumentVerifyPage = lazy(() => import('./features/documents/AdminDocumentVerifyPage.jsx'));
const AdminPromotionList = lazy(() => import('./features/promotions/AdminPromotionList.jsx'));

// Develop gated /admin/promotions to MANAGER only (RequireRole); the single
// lib/ RoleGuard takes a predicate instead. Top-level so the guard's effect
// dependency stays stable across renders.
const isManager = (user) => user?.role === 'MANAGER';

function LazyRoute({ children }) {
  return <Suspense fallback={<SessionSkeleton label="Đang tải trang…" />}>{children}</Suspense>;
}

const NOT_FOUND = <StatusPage code="404" title="Không tìm thấy trang" text="Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển." />;

function AuthRouteRedirect({ mode }) {
  const { status, user, openAuth } = useAuth();

  useEffect(() => {
    if (status === 'anonymous') {
      openAuth({ mode });
    }
  }, [status, mode, openAuth]);

  if (status === 'idle' || status === 'restoring') {
    return <SessionSkeleton label="Đang tải trang…" />;
  }
  if (status === 'authenticated') {
    if (isCustomer(user)) return <Navigate to="/app" replace />;
    if (isStaffOrManager(user)) return <Navigate to="/admin" replace />;
  }
  return <Navigate to="/" replace />;
}

function RouteFade() {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
    const fade = document.getElementById('root')?.animate?.(
      [{ opacity: 0.45 }, { opacity: 1 }],
      { duration: 200, easing: 'ease-out' },
    );
    return () => fade?.cancel();
  }, [pathname]);
  return null;
}

function App() {
  return (
    <BrowserRouter future={routerFuture}>
      <RouteFade />
      <ThemeProvider>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthRouteRedirect mode="login" />} />
            <Route path="/register" element={<AuthRouteRedirect mode="register" />} />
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
                restoringFallback={<SessionSkeleton label="Đang tải trang…" />}
              ><LazyRoute><AdminLayout /></LazyRoute></RoleGuard>
            )}>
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
              <Route path="promotions" element={(
                <RoleGuard
                  allow={isManager}
                  forbiddenMessage="Chức năng Khuyến mãi chỉ dành cho tài khoản Quản lý."
                  anonymousAction="login"
                  loginMessage="Vui lòng đăng nhập tài khoản MANAGER để tiếp tục vào khu vực này."
                  loginSuccess="Đăng nhập thành công. Đang đưa bạn vào trang quản trị đã yêu cầu."
                  returnToPrefix="/admin"
                  forbiddenTo="/admin/403"
                  restoringFallback={<SessionSkeleton label="Đang tải trang…" />}
                ><LazyRoute><AdminPromotionList /></LazyRoute></RoleGuard>
              )} />
              <Route path="*" element={NOT_FOUND} />
            </Route>

            {/* 403 pages live OUTSIDE the guards: a forbidden user must be able
                to render them (inside the guarded subtree the guard returns
                null and the page would be blank). */}
            <Route path="/admin/403" element={<StatusPage code="403" title="Không có quyền truy cập" text="Tài khoản của bạn không đủ quyền để mở trang này trong khu vực quản trị EVRide." />} />
            <Route path="/403" element={<StatusPage code="403" title="Không có quyền truy cập" text="Tài khoản của bạn không đủ quyền để mở khu vực khách hàng của EVRide." />} />
            <Route path="/404" element={NOT_FOUND} />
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
