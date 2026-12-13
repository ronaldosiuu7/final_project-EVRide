import React from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import '../styles/admin.css';
import { useSession } from '../lib/auth.jsx';
import { ThemeToggle } from '../lib/theme.jsx';
import { Icon } from '../lib/icons.jsx';

const NAV_ITEMS = [
  { to: '/admin', label: 'Tổng quan', end: true },
  { to: '/admin/vehicles', label: 'Danh sách ô tô điện' },
  { to: '/admin/stations', label: 'Danh sách trạm' },
];

const AdminLayout = () => {
  const { user, signOut } = useSession();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try { await signOut(); } catch { /* session already gone */ }
    navigate('/');
  };

  return (
    <div className="admin-container">
      <aside className="admin-sidebar">
        <div className="admin-brand">EVRide Admin / Staff</div>
        <nav aria-label="Điều hướng quản trị">
          <ul className="admin-nav">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => isActive ? 'admin-nav-link active' : 'admin-nav-link'}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <div className="admin-main">
        <header className="admin-header">
          <p className="admin-header-title">Bảng điều khiển Quản trị &amp; Nhân viên</p>
          <div className="admin-header-actions">
            <span>Vai trò: {user?.role || 'Staff'}</span>
            <span>{user?.name || user?.email || ''}</span>
            <ThemeToggle />
            <Link className="btn btn-outline btn-sm" to="/"><Icon name="home" size={15} /> Trang chủ</Link>
            <button className="btn btn-ghost btn-sm" type="button" onClick={handleLogout}>
              <Icon name="logout" size={15} /> Đăng xuất
            </button>
          </div>
        </header>
        <main className="admin-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
