import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';

// Auth gate: never navigates away for a guest (opens the in-page modal instead),
// but a signed-in CUSTOMER continues into the customer shell.
export function useVehicleGate(options = {}) {
  const { status, user, openAuth, showNotice, setReturnTo } = useAuth();
  const navigate = useNavigate();
  const { onBeforeOpenAuth } = options;

  return useCallback((vehicle) => {
    if (status === 'idle' || status === 'restoring') {
      showNotice('Đang khôi phục phiên. Vui lòng thử lại sau vài giây.');
      return;
    }

    const id = vehicle?.id;
    const target = `/app/rentals${id ? `?vehicleId=${encodeURIComponent(String(id))}` : ''}`;
    const name = vehicle?.name || 'xe này';
    const context = {
      message: `Vui lòng đăng nhập hoặc đăng ký tài khoản để tiếp tục chọn xe ${name}.`,
      success: `Đã đăng nhập. Bạn có thể tiếp tục chọn xe ${name}.`,
    };

    if (status === 'authenticated') {
      if (user?.role !== 'CUSTOMER') {
        showNotice('Tài khoản của bạn không đủ quyền thuê xe.');
        navigate('/403');
        return;
      }
      onBeforeOpenAuth?.();
      navigate(target);
      return;
    }

    setReturnTo(target);
    onBeforeOpenAuth?.();
    openAuth({ mode: 'login', context });
  }, [status, user?.role, openAuth, showNotice, setReturnTo, navigate, onBeforeOpenAuth]);
}
