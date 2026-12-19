import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Button,
  Modal,
  StatusBadge,
  Tabs,
  TextField,
  useToast,
} from '../components/ui';
import {
  BoltIcon,
  CloseIcon,
  LogOutIcon,
  MenuIcon,
} from '../components/customer/CustomerIcons.jsx';
import { listTopupRequests, listUserDocuments, updateMyProfile } from '../services/accountsApi';
import { listDueCheckIns } from '../services/rentalsApi';
import { getApiErrorMessage } from '../utils/errorMessages';
import { getStatusMeta } from '../utils/statusConfig';
import { mapApiFieldErrors } from '../utils/validation';
import '../styles/admin.css';
import { api, captureIdentity, isSameIdentity } from '../lib/api.js';
import { useSession } from '../lib/auth.jsx';
import { ThemeToggle } from '../lib/theme.jsx';
import { Icon } from '../lib/icons.jsx';

const NAV_GROUPS = [
  {
    title: 'Tổng quan & Báo cáo',
    items: [
      { to: '/admin', label: 'Tổng quan', icon: 'grid', end: true, roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/reports', label: 'Báo cáo doanh thu', icon: 'receipt', end: true, roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/reports/operations', label: 'Phân tích mở rộng', icon: 'sparkles', roles: ['STAFF', 'MANAGER'] },
    ],
  },
  {
    title: 'Đội xe & Trạm',
    items: [
      { to: '/admin/vehicles', label: 'Xe máy điện', icon: 'bike', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/stations', label: 'Trạm xe máy điện', icon: 'pin', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/prices', label: 'Bảng giá theo xe', icon: 'fileText', roles: ['STAFF', 'MANAGER'] },
    ],
  },
  {
    title: 'Vận hành chuyến',
    items: [
      { to: '/admin/rentals', label: 'Lượt giữ & chuyến thuê', icon: 'route', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/check-ins', label: 'Kiểm tra 24 giờ', icon: 'clock', roles: ['STAFF', 'MANAGER'], badgeKey: 'checkIns' },
    ],
  },
  {
    title: 'Hỗ trợ & Sự cố',
    items: [
      { to: '/admin/tickets', label: 'Yêu cầu hỗ trợ', icon: 'messageCircle', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/maintenance', label: 'Phiếu bảo trì', icon: 'refresh', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/incidents', label: 'Hồ sơ sự cố', icon: 'alert', roles: ['STAFF', 'MANAGER'] },
    ],
  },
  {
    title: 'Tài khoản & Chính sách',
    items: [
      { to: '/admin/users', label: 'Tài khoản', icon: 'user', roles: ['STAFF', 'MANAGER'] },
      { to: '/admin/topups', label: 'Duyệt nạp tiền ví', icon: 'wallet', roles: ['STAFF', 'MANAGER'], badgeKey: 'topups' },
      { to: '/admin/documents', label: 'Xác minh giấy tờ', icon: 'idCard', roles: ['STAFF', 'MANAGER'], badgeKey: 'documents' },
      {
        to: '/admin/promotions',
        label: 'Khuyến mãi',
        icon: 'gift',
        roles: ['MANAGER'],
        roleTag: 'Quản lý',
      },
    ],
  },
];

function resolveCurrentNavLabel(pathname) {
  let best = null;
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      const matched = item.end
        ? pathname === item.to
        : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (matched && (!best || item.to.length > best.to.length)) {
        best = item;
      }
    }
  }
  return best?.label || 'Hệ thống Vận hành EVRide';
}

function getInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'NV';
  if (words.length === 1) return words[0][0].toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

function AccountSecurityModal({ user, displayName, onProfileUpdated, onChangePassword, onClose }) {
  const toast = useToast();
  const [tab, setTab] = useState('password');
  const [name, setName] = useState(displayName || user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const roleLabel = getStatusMeta('userRole', user?.role).label;

  const handleProfileSubmit = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) {
      setFieldErrors({ name: 'Tên hiển thị phải từ 1 đến 100 ký tự.' });
      return;
    }
    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      const res = await updateMyProfile({ name: trimmed });
      toast.success('Đã cập nhật tên hiển thị.');
      onProfileUpdated(res.data?.name || trimmed);
    } catch (err) {
      setFieldErrors(mapApiFieldErrors(err));
      setFormError(getApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (event) => {
    event.preventDefault();
    const errors = {};
    if (!currentPassword) {
      errors.current_password = 'Vui lòng nhập mật khẩu hiện tại.';
    }
    if (newPassword.length < 12 || newPassword.length > 128) {
      errors.new_password = 'Mật khẩu mới phải từ 12 đến 128 ký tự (giữ nguyên khoảng trắng nếu có).';
    }
    if (confirmPassword !== newPassword) {
      errors.confirm_password = 'Xác nhận mật khẩu mới chưa khớp.';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      const changed = await onChangePassword({
        currentPassword,
        newPassword,
      });
      if (!changed) {
        setFormError('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.');
        return;
      }
      toast.success('Đã đổi mật khẩu. Toàn bộ phiên đã được thu hồi, vui lòng đăng nhập lại.');
    } catch (err) {
      setFieldErrors(mapApiFieldErrors(err));
      setFormError(getApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title="Hồ sơ cá nhân & Bảo mật"
      onClose={onClose}
      closeDisabled={submitting}
      footer={
        <>
          <Button onClick={onClose} disabled={submitting}>
            Đóng
          </Button>
          {tab === 'profile' ? (
            <Button type="submit" form="self-profile-form" variant="primary" loading={submitting}>
              Lưu tên hiển thị
            </Button>
          ) : (
            <Button type="submit" form="self-password-form" variant="primary" loading={submitting}>
              Đổi mật khẩu &amp; Đăng xuất
            </Button>
          )}
        </>
      }
    >
      <div className="stack-md">
        <p className="muted">
          Tài khoản: <strong>{user.email}</strong> ({roleLabel})
        </p>

        <Tabs
          activeKey={tab}
          onChange={(nextTab) => {
            setTab(nextTab);
            setFieldErrors({});
            setFormError('');
          }}
          tabs={[
            { key: 'password', label: 'Đổi mật khẩu' },
            { key: 'profile', label: 'Đổi tên hiển thị' },
          ]}
        />

        {tab === 'profile' ? (
          <form id="self-profile-form" onSubmit={handleProfileSubmit} className="stack-md">
            <TextField
              label="Tên hiển thị"
              required
              maxLength={100}
              value={name}
              error={fieldErrors.name}
              onChange={(e) => setName(e.target.value)}
            />
            {formError && (
              <div className="alert alert-danger" role="alert">
                {formError}
              </div>
            )}
          </form>
        ) : (
          <form id="self-password-form" onSubmit={handlePasswordSubmit} className="stack-md">
            <div className="alert alert-info">
              Để bảo vệ tài khoản, sau khi đổi mật khẩu thành công, toàn bộ phiên đăng nhập hiện có sẽ được thu hồi và bạn cần đăng nhập lại.
            </div>
            <TextField
              label="Mật khẩu hiện tại"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              error={fieldErrors.current_password}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <TextField
              label="Mật khẩu mới (12–128 ký tự)"
              type="password"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={newPassword}
              error={fieldErrors.new_password}
              hint="Giữ nguyên khoảng trắng nếu mật khẩu có chứa khoảng trắng."
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <TextField
              label="Nhập lại mật khẩu mới"
              type="password"
              required
              autoComplete="new-password"
              value={confirmPassword}
              error={fieldErrors.confirm_password}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            {formError && (
              <div className="alert alert-danger" role="alert">
                {formError}
              </div>
            )}
          </form>
        )}
      </div>
    </Modal>
  );
}

export default function AdminLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [overrideName, setOverrideName] = useState(null);
  const [badges, setBadges] = useState({});
  const location = useLocation();
  const { user, signOut, setUser } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    setSidebarOpen(false);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [location.pathname]);

  // Nhắc nhẹ số lượng việc chờ xử lý trên sidebar (fail-soft, không chặn render).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) {
      setBadges({});
      return undefined;
    }
    const controller = new AbortController();
    Promise.allSettled([
      listDueCheckIns({ page: 1, page_size: 1 }, { signal: controller.signal }),
      listTopupRequests({ status: 'PENDING', page: 1, page_size: 1 }, { signal: controller.signal }),
      listUserDocuments({ status: 'PENDING', page: 1, page_size: 1 }, { signal: controller.signal }),
    ]).then(([checkInsRes, topupsRes, docsRes]) => {
      if (controller.signal.aborted) return;
      setBadges({
        checkIns: checkInsRes.status === 'fulfilled' ? (checkInsRes.value?.meta?.total ?? 0) : 0,
        topups: topupsRes.status === 'fulfilled' ? (topupsRes.value?.meta?.total ?? 0) : 0,
        documents: docsRes.status === 'fulfilled' ? (docsRes.value?.meta?.total ?? 0) : 0,
      });
    });
    return () => controller.abort();
  }, [userId, location.pathname]);

  useEffect(() => {
    setOverrideName(null);
  }, [user?.id, user?.name]);

  useEffect(() => {
    if (!sidebarOpen || typeof window === 'undefined') return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sidebarOpen]);

  const role = user?.role;
  const displayName = overrideName ?? user?.name;

  const currentLabel = resolveCurrentNavLabel(location.pathname);
  const initials = getInitials(displayName);

  const handleLogout = async () => {
    try { await signOut(); } catch { /* session already gone */ }
    navigate('/');
  };

  return (
    <div className="admin-container">
      <a href="#admin-main-content" className="admin-skip-link">
        Chuyển tới nội dung vận hành
      </a>

      <aside className={sidebarOpen ? 'admin-sidebar open' : 'admin-sidebar'} id="admin-sidebar">
        <div className="admin-brand">
          <div className="admin-brand-row">
            <span className="admin-brand-mark" aria-hidden="true">
              <BoltIcon size={18} />
            </span>
            <div className="admin-brand-copy">
              <span className="admin-brand-title">EVRide</span>
              <span className="admin-brand-sub">Trung tâm Vận hành</span>
            </div>
          </div>
          <button
            type="button"
            className="admin-sidebar-close"
            aria-label="Đóng thanh điều hướng"
            onClick={() => setSidebarOpen(false)}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <nav className="admin-nav-groups" aria-label="Điều hướng vận hành">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) => !role || item.roles.includes(role));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title} className="admin-nav-group">
                <div className="admin-nav-group-label">{group.title}</div>
                <ul className="admin-nav">
                  {visibleItems.map((item) => {
                    const count = item.badgeKey ? Number(badges[item.badgeKey] || 0) : 0;
                    return (
                      <li key={item.to}>
                        <NavLink
                          to={item.to}
                          end={item.end}
                          className={({ isActive }) =>
                            isActive ? 'admin-nav-link active' : 'admin-nav-link'
                          }
                        >
                          <span className="admin-nav-link-main">
                            <span className="admin-nav-icon" aria-hidden="true">
                              <Icon name={item.icon} size={18} />
                            </span>
                            <span>{item.label}</span>
                          </span>
                          {count > 0 && (
                            <span className="admin-nav-count" aria-label={`${count} việc đang chờ`}>
                              {count > 99 ? '99+' : count}
                            </span>
                          )}
                          {item.roleTag && <span className="admin-nav-role-tag">{item.roleTag}</span>}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className="admin-sidebar-footer">
          <Link to="/map" className="admin-sidebar-portal-link">
            <Icon name="pin" size={16} />
            <span>Xem bản đồ trạm công khai</span>
          </Link>
          {user && (
            <div className="admin-sidebar-mobile-actions">
              <Link to="/" className="admin-sidebar-portal-link">
                <Icon name="home" size={15} />
                <span>Trang chủ</span>
              </Link>
              <button
                type="button"
                className="admin-sidebar-portal-link"
                onClick={() => {
                  setSidebarOpen(false);
                  setAccountModalOpen(true);
                }}
              >
                <Icon name="key" size={15} />
                <span>Hồ sơ &amp; Bảo mật</span>
              </button>
              <button
                type="button"
                className="admin-sidebar-portal-link admin-sidebar-logout-btn"
                onClick={handleLogout}
              >
                <Icon name="logout" size={15} />
                <span>Đăng xuất</span>
              </button>
            </div>
          )}
        </div>
      </aside>

      <div
        className={sidebarOpen ? 'sidebar-backdrop open' : 'sidebar-backdrop'}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <div className="admin-main">
        <header className="admin-header">
          <div className="admin-header-title">
            <Link className="admin-header-brand" to="/" aria-label="EVRide — về trang chủ">
              <span className="admin-brand-mark" aria-hidden="true">
                <BoltIcon size={18} />
              </span>
            </Link>
            <Button
              size="sm"
              className="menu-toggle"
              aria-label={sidebarOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
              aria-controls="admin-sidebar"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen((open) => !open)}
            >
              {sidebarOpen ? <CloseIcon size={17} /> : <MenuIcon size={17} />}
            </Button>
            <div className="admin-breadcrumb">
              <span className="muted">Vận hành</span>
              <span className="muted" aria-hidden="true">/</span>
              <h3>{currentLabel}</h3>
            </div>
          </div>

          <div className="admin-header-meta admin-header-actions">
            {user && (
              <>
                <div className="admin-user-chip">
                  <span className="admin-avatar" aria-hidden="true">{initials}</span>
                  <span className="admin-header-user">
                    <strong>{displayName}</strong>
                    {user.email ? <span className="admin-header-email">{user.email}</span> : null}
                  </span>
                  <StatusBadge domain="userRole" value={user.role} />
                </div>
                <ThemeToggle />
                <Link className="btn btn-outline btn-sm admin-header-desktop-only" to="/"><Icon name="home" size={15} /> Trang chủ</Link>
                <Button size="sm" className="admin-header-desktop-only" aria-label="Hồ sơ &amp; Bảo mật" title="Hồ sơ &amp; Bảo mật" onClick={() => setAccountModalOpen(true)}>
                  <span className="admin-avatar admin-action-icon" aria-hidden="true">{initials}</span>
                  <span className="admin-action-label">Hồ sơ &amp; Bảo mật</span>
                </Button>
                <Button size="sm" variant="ghost" className="admin-header-desktop-only" aria-label="Đăng xuất" title="Đăng xuất" onClick={handleLogout}>
                  <LogOutIcon className="admin-action-icon" size={19} />
                  <span className="admin-action-label">Đăng xuất</span>
                </Button>
              </>
            )}
          </div>
        </header>

        <main id="admin-main-content" className="admin-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      {accountModalOpen && user && (
        <AccountSecurityModal
          user={user}
          displayName={displayName}
          onClose={() => setAccountModalOpen(false)}
          onProfileUpdated={(nextName) => {
            setOverrideName(nextName);
            setUser({ ...user, name: nextName });
            setAccountModalOpen(false);
          }}
          onChangePassword={async ({ currentPassword, newPassword }) => {
            // Identity continuity across the await (PasswordTab pattern):
            // never close/sign out a session that replaced ours mid-flight.
            const identity = captureIdentity();
            await api.changePassword({ current_password: currentPassword, new_password: newPassword });
            if (!isSameIdentity(identity)) return false;
            setAccountModalOpen(false);
            try { await signOut(); } catch { /* backend already revoked the session */ }
            navigate('/');
            return true;
          }}
        />
      )}
    </div>
  );
}
