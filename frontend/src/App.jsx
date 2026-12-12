import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, isCustomer, isStaffOrManager } from './lib/auth.jsx';
import { ThemeProvider } from './lib/theme.jsx';
import NoticeToast from './lib/NoticeToast.jsx';
import RoleGuard from './lib/RoleGuard.jsx';
import StatusPage from './lib/StatusPage.jsx';
import LandingPage from './features/landing/LandingPage.jsx';
import AuthModal from './features/landing/AuthModal.jsx';
import CustomerLayout, { CustomerShellSkeleton } from './features/customer/CustomerLayout.jsx';
import { CustomerOverview } from './features/customer/CustomerPages.jsx';
import ProfilePage from './features/customer/ProfilePage.jsx';
import RentalsPage from './features/customer/RentalsPage.jsx';
import WalletPage from './features/customer/WalletPage.jsx';
import HistoryPage from './features/customer/HistoryPage.jsx';
import SupportPage from './features/customer/SupportPage.jsx';
import StationExplorerPage from './features/map/StationExplorerPage.jsx';
import StationMapPage from './features/customer/StationMapPage.jsx';
import './styles/customer.css';
import AdminLayout from './layouts/AdminLayout';
import AdminDashboard from './features/admin/AdminDashboard';
import AdminVehicleList from './features/vehicles/AdminVehicleList';
import AdminStationList from './features/stations/AdminStationList';

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/map" element={<StationExplorerPage />} />
      <Route path="/app" element={(
        <RoleGuard
          allow={isCustomer}
          forbiddenMessage="Tài khoản của bạn không có quyền truy cập khu vực khách hàng."
          anonymousAction="login"
          loginMessage="Vui lòng đăng nhập tài khoản CUSTOMER để tiếp tục vào khu vực này."
          loginSuccess="Đăng nhập thành công. Đang đưa bạn vào trang đã yêu cầu."
          returnToPrefix="/app"
          restoringFallback={<CustomerShellSkeleton />}
        ><CustomerLayout /></RoleGuard>
      )}>
        <Route index element={<CustomerOverview />} />
        <Route path="overview" element={<Navigate to="/app" replace />} />
        <Route path="rentals" element={<RentalsPage />} />
        <Route path="rental" element={<Navigate to="/app/rentals" replace />} />
        <Route path="ride" element={<Navigate to="/app/rentals" replace />} />
        <Route path="wallet" element={<WalletPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="map" element={<StationMapPage />} />
        <Route path="support" element={<SupportPage />} />
      </Route>
      <Route path="/403" element={<StatusPage code="403" title="Không có quyền truy cập" text="Tài khoản của bạn không đủ quyền để mở khu vực khách hàng của EVRide." />} />
      <Route path="*" element={<StatusPage code="404" title="Không tìm thấy trang" text="Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển." />} />
    </Routes>
  );
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
      <AuthProvider>
        <Routes>
          <Route path="/admin" element={(
            <RoleGuard
              allow={isStaffOrManager}
              forbiddenMessage="Tài khoản của bạn không có quyền truy cập khu vực quản trị."
              anonymousAction="home"
            ><AdminLayout /></RoleGuard>
          )}>
            <Route index element={<AdminDashboard />} />
            <Route path="vehicles" element={<AdminVehicleList />} />
            <Route path="stations" element={<AdminStationList />} />
          </Route>
          <Route path="*" element={<AppRoutes />} />
        </Routes>
        <AuthModal />
        <NoticeToast />
      </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
