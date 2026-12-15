import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  api,
  applyUser,
  captureIdentity,
  clearSession,
  getSnapshot,
  isSameIdentity,
  subscribe,
} from './api.js';

// Two contexts: session identity (changes rarely) vs UI state (modal,
// notice, returnTo — changes on every toast/modal interaction). Consumers
// that only need identity subscribe via useSession and do not re-render
// when a toast appears; useAuth keeps the combined back-compat shape.
const SessionContext = createContext(null);
const UiContext = createContext(null);

export function isCustomer(user) {
  return user?.role === 'CUSTOMER';
}

export function isStaffOrManager(user) {
  return user?.role === 'STAFF' || user?.role === 'MANAGER';
}

// CustomerLayout calls changePassword({ currentPassword, newPassword }); the
// backend ChangePasswordRequest expects current_password/new_password. Delegate
// to the lib transport seam (POST + CSRF + credentials, never blind-retried)
// and mirror the old authBridge session revocation only for the same identity
// so a late response cannot sign out an account that replaced ours mid-flight.
async function changePassword({ currentPassword, newPassword } = {}) {
  const identity = captureIdentity();
  try {
    const result = await api.changePassword({
      current_password: String(currentPassword ?? ''),
      new_password: String(newPassword ?? ''),
    });
    if (isSameIdentity(identity)) {
      try { await api.logout(); } catch { /* backend already revoked the session */ }
    }
    return result?.data ?? { changed: true, reauthenticate: true };
  } catch (error) {
    if (isSameIdentity(identity) && error?.status === 401 && error?.code === 'TOKEN_EXPIRED') {
      clearSession();
    }
    throw error;
  }
}

export function AuthProvider({ children }) {
  const [snapshot, setSnapshot] = useState(getSnapshot);
  const [modal, setModal] = useState({ open: false, mode: 'login', context: null });
  const [notice, setNotice] = useState(null);
  const [returnTo, setReturnTo] = useState(null);

  useEffect(() => subscribe(setSnapshot), []);
  useEffect(() => { api.restore(); }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const openAuth = useCallback((options = {}) => {
    setModal({ open: true, mode: options.mode || 'login', context: options.context || null });
  }, []);

  const closeAuth = useCallback(() => {
    setModal((current) => ({ ...current, open: false, context: null }));
  }, []);

  const switchMode = useCallback((mode) => setModal((current) => ({ ...current, mode })), []);

  const showNotice = useCallback((text) => setNotice({ id: Date.now(), text }), []);
  const clearNotice = useCallback(() => setNotice(null), []);

  const sessionValue = useMemo(() => ({
    status: snapshot.status,
    user: snapshot.user,
    signIn: api.login,
    signUp: api.register,
    signOut: api.logout,
    changePassword,
    setUser: applyUser,
  }), [snapshot.status, snapshot.user]);

  const uiValue = useMemo(() => ({
    modal,
    notice,
    returnTo,
    setReturnTo,
    openAuth,
    closeAuth,
    switchMode,
    showNotice,
    clearNotice,
  }), [modal, notice, returnTo, openAuth, closeAuth, switchMode, showNotice, clearNotice]);

  return (
    <SessionContext.Provider value={sessionValue}>
      <UiContext.Provider value={uiValue}>{children}</UiContext.Provider>
    </SessionContext.Provider>
  );
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside AuthProvider');
  return context;
}

export function useAuth() {
  const session = useContext(SessionContext);
  const ui = useContext(UiContext);
  if (!session || !ui) throw new Error('useAuth must be used inside AuthProvider');
  return { ...session, ...ui };
}
