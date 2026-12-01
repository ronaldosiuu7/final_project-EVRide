import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

function SessionSkeleton() {
  return (
    <div className="customer-app">
      <div className="customer-session-loading" role="status" aria-live="polite">
        <span className="customer-session-spinner"><Icon name="refresh" size={24} /></span>
        <p>Đang khôi phục phiên của bạn…</p>
      </div>
    </div>
  );
}

export default function CustomerGuard({ children }) {
  const { status, user, setReturnTo, openAuth, showNotice } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (status === 'anonymous') {
      const target = `${location.pathname}${location.search}`;
      setReturnTo(target.startsWith('/app') ? target : null);
      openAuth({
        mode: 'login',
        context: {
          message: 'Vui lòng đăng nhập tài khoản CUSTOMER để tiếp tục vào khu vực này.',
          success: 'Đăng nhập thành công. Đang đưa bạn vào trang đã yêu cầu.',
        },
      });
      navigate('/', { replace: true });
      return;
    }
    if (status === 'authenticated' && user?.role && user.role !== 'CUSTOMER') {
      showNotice('Tài khoản của bạn không có quyền truy cập khu vực khách hàng.');
      navigate('/403', { replace: true });
    }
  }, [status, user?.role, location.pathname, location.search, setReturnTo, openAuth, showNotice, navigate]);

  if (status === 'idle' || status === 'restoring') return <SessionSkeleton />;
  if (status !== 'authenticated' || user?.role !== 'CUSTOMER') return null;
  return children;
}
