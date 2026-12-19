import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { Icon } from './icons.jsx';
import '../styles/status.css';

/**
 * Route guard shared by the customer (/app) and admin (/admin) surfaces.
 * Owns the session skeleton, the anonymous redirect and the wrong-role
 * notice + /403 redirect. The two policies are declared at the call site:
 * `allow` predicate, `forbiddenMessage`, and `anonymousAction` —
 * 'login' preserves returnTo (pathname+search under `returnToPrefix`),
 * opens the auth modal with loginMessage/loginSuccess, then goes home;
 * 'home' only navigates home.
 */
export function SessionSkeleton({ label = 'Đang khôi phục phiên của bạn…' }) {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-spinner"><Icon name="refresh" size={24} /></span>
      <p>{label}</p>
    </div>
  );
}

export default function RoleGuard({
  allow,
  forbiddenMessage,
  anonymousAction,
  loginMessage,
  loginSuccess,
  returnToPrefix,
  forbiddenTo = '/403',
  restoringFallback,
  children,
}) {
  const { status, user, setReturnTo, openAuth, showNotice } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (status === 'anonymous') {
      if (anonymousAction === 'login') {
        const target = `${location.pathname}${location.search}`;
        const rp = returnToPrefix;
        const underPrefix = Boolean(rp) && (target === rp || target.startsWith(`${rp}/`) || target.startsWith(`${rp}?`) || target.startsWith(`${rp}#`));
        setReturnTo(underPrefix ? target : null);
        openAuth({
          mode: 'login',
          context: {
            message: loginMessage,
            success: loginSuccess,
          },
        });
      }
      navigate('/', { replace: true });
      return;
    }
    if (status === 'authenticated' && user?.role && !allow(user)) {
      showNotice(forbiddenMessage, 'error');
      navigate(forbiddenTo, { replace: true });
    }
  }, [status, user?.role, location.pathname, location.search, allow, forbiddenMessage, anonymousAction, loginMessage, loginSuccess, returnToPrefix, forbiddenTo, setReturnTo, openAuth, showNotice, navigate]);

  if (status === 'idle' || status === 'restoring') return restoringFallback ?? <SessionSkeleton />;
  if (status !== 'authenticated' || !allow(user)) return null;
  return children;
}
