import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, applyUser, getSnapshot, subscribe } from './api.js';

const AuthContext = createContext(null);

export function isCustomer(user) {
  return user?.role === 'CUSTOMER';
}

export function isStaffOrManager(user) {
  return user?.role === 'STAFF' || user?.role === 'MANAGER';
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

  // Stable identity unless a consumed field changes, so a store snapshot
  // replacement with the same status/user does not re-render every consumer.
  const value = useMemo(() => ({
    status: snapshot.status,
    user: snapshot.user,
    modal,
    notice,
    returnTo,
    setReturnTo,
    openAuth,
    closeAuth,
    switchMode,
    showNotice,
    clearNotice,
    signIn: api.login,
    signUp: api.register,
    signOut: api.logout,
    setUser: applyUser,
  }), [snapshot.status, snapshot.user, modal, notice, returnTo, openAuth, closeAuth, switchMode, showNotice, clearNotice]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
