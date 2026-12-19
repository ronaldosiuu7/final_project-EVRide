import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, captureIdentity, getSnapshot, isSameIdentity } from '../../lib/api.js';
import { useFocusFirstError, useSubmit } from '../../lib/useSubmit.js';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

// Password tab: change-password form with local validation, identity
// continuity across the await (never sign out a session that replaced
// ours), then sign-out + login modal choreography.
export default function PasswordTab() {
  const { showNotice, signOut, openAuth } = useAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const identityRef = useRef(null);
  const currentRef = useRef(null);
  const newRef = useRef(null);
  const confirmRef = useRef(null);

  const passwordForm = useSubmit(
    async () => {
      await api.changePassword({ current_password: currentPassword, new_password: newPassword });
      // Never sign out (or navigate) a session that replaced ours mid-flight.
      if (!isSameIdentity(identityRef.current)) return { identityChanged: true };
      try { await signOut(); } catch { /* backend already revoked the session */ }
      return { identityChanged: getSnapshot().status === 'authenticated' };
    },
    {
      onSuccess: (result) => {
        if (result?.identityChanged) {
          showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error');
          return;
        }
        setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
        showNotice('Đã đổi mật khẩu. Vui lòng đăng nhập lại.');
        openAuth({ mode: 'login', context: { message: 'Mật khẩu đã được thay đổi. Vui lòng đăng nhập lại để tiếp tục.' } });
        navigate('/');
      },
      messageForError: (error, fields) => {
        if (Object.keys(fields).length) return null;
        showNotice(error?.message || 'Không thể đổi mật khẩu.', 'error');
        return null;
      },
    },
  );
  useFocusFirstError(passwordForm.fieldErrors, passwordForm.busy, {
    current_password: currentRef, new_password: newRef, confirm_password: confirmRef,
  });

  const submitPassword = (event) => {
    event.preventDefault();
    const local = {};
    if (!currentPassword) local.current_password = 'Vui lòng nhập mật khẩu hiện tại.';
    if (!newPassword) local.new_password = 'Vui lòng nhập mật khẩu mới.';
    else if (newPassword.length < 12) local.new_password = 'Mật khẩu mới phải có ít nhất 12 ký tự.';
    if (confirmPassword !== newPassword) local.confirm_password = 'Mật khẩu xác nhận chưa khớp.';
    if (Object.keys(local).length) {
      passwordForm.setFieldErrors(local);
      return undefined;
    }
    identityRef.current = captureIdentity();
    return passwordForm.submit();
  };

  return (
        <section className="customer-card profile-card ev-enter" role="tabpanel">
          <h2>Đổi mật khẩu</h2>
          <p className="customer-muted">Sau khi đổi, hệ thống thu hồi phiên hiện tại và yêu cầu đăng nhập lại.</p>
          <form onSubmit={submitPassword} noValidate>
            <div className="customer-form-field">
              <label htmlFor="current-password">Mật khẩu hiện tại</label>
              <div className="customer-password-wrap">
                <input ref={currentRef} id="current-password" name="current_password" type={showPasswords ? 'text' : 'password'} autoComplete="current-password" value={currentPassword} onChange={(e) => { setCurrentPassword(e.target.value); passwordForm.setFieldErrors((c) => ({ ...c, current_password: undefined })); }} />
                {passwordForm.fieldErrors.current_password && <span className="customer-field-error">{passwordForm.fieldErrors.current_password}</span>}
              </div>
            </div>
            <div className="customer-form-field">
              <label htmlFor="new-password">Mật khẩu mới</label>
              <input ref={newRef} id="new-password" name="new_password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" value={newPassword} onChange={(e) => { setNewPassword(e.target.value); passwordForm.setFieldErrors((c) => ({ ...c, new_password: undefined })); }} />
              {passwordForm.fieldErrors.new_password && <span className="customer-field-error">{passwordForm.fieldErrors.new_password}</span>}
            </div>
            <div className="customer-form-field">
              <label htmlFor="confirm-password">Xác nhận mật khẩu mới</label>
              <input ref={confirmRef} id="confirm-password" name="confirm_password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); passwordForm.setFieldErrors((c) => ({ ...c, confirm_password: undefined })); }} />
              {passwordForm.fieldErrors.confirm_password && <span className="customer-field-error">{passwordForm.fieldErrors.confirm_password}</span>}
            </div>
            <label className="customer-check"><input type="checkbox" checked={showPasswords} onChange={(e) => setShowPasswords(e.target.checked)} /> Hiện mật khẩu</label>
            <button className="customer-save" type="submit" disabled={passwordForm.busy}><Icon name="key" size={16} /> {passwordForm.busy ? 'Đang đổi…' : 'Đổi mật khẩu'}</button>
          </form>
        </section>
  );
}
