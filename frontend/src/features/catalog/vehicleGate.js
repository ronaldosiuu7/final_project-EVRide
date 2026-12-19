import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, isCustomer } from '../../lib/auth.jsx';

// Auth gate: never navigates away for a guest (opens the in-page modal instead),
// but a signed-in CUSTOMER continues into the customer shell.
export function useVehicleGate(options = {}) {
  const { status, user, openAuth, showNotice, setReturnTo } = useAuth();
  const navigate = useNavigate();
  const { onBeforeOpenAuth } = options;

  return useCallback((vehicle) => {
    if (status === 'idle' || status === 'restoring') {
      showNotice('Đang khôi phục phiên. Vui lòng thử lại sau vài giây.', 'info');
      return;
    }

    const id = vehicle?.id;
    const target = `/app/rentals${id ? `?vehicleId=${encodeURIComponent(String(id))}` : ''}`;
    const name = vehicle?.name || 'xe này';
    const context = {
      message: `Tạo tài khoản miễn phí để giữ xe ${name} trong 30 phút. Đã có tài khoản? Chuyển sang tab Đăng nhập.`,
      success: `Đã xong. Tiếp tục giữ xe ${name}.`,
    };

    if (status === 'authenticated') {
      if (!isCustomer(user)) {
        showNotice('Tài khoản của bạn không đủ quyền thuê xe.', 'error');
        navigate('/403');
        return;
      }
      onBeforeOpenAuth?.();
      navigate(target);
      return;
    }

    setReturnTo(target);
    onBeforeOpenAuth?.();
    openAuth({ mode: 'register', context });
  }, [status, user?.role, openAuth, showNotice, setReturnTo, navigate, onBeforeOpenAuth]);
}
