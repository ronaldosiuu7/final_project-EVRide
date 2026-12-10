import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, isStaffOrManager } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

export default function AdminGuard({ children }) {
  const { status, user, showNotice } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (status === 'anonymous') {
      navigate('/', { replace: true });
      return;
    }
    if (status === 'authenticated' && user?.role && !isStaffOrManager(user)) {
      showNotice('Tài khoản của bạn không có quyền truy cập khu vực quản trị.');
      navigate('/403', { replace: true });
    }
  }, [status, user?.role, showNotice, navigate]);

  if (status === 'idle' || status === 'restoring') {
    return (
      <div className="customer-app">
        <div className="customer-session-loading" role="status" aria-live="polite">
          <span className="customer-session-spinner"><Icon name="refresh" size={24} /></span>
          <p>Đang khôi phục phiên của bạn…</p>
        </div>
      </div>
    );
  }
  if (status !== 'authenticated' || !isStaffOrManager(user)) return null;
  return children;
}
