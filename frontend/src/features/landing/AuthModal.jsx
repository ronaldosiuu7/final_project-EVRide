import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { extractFieldErrors } from '../../lib/api.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTER_SUCCESS_BANNER = 'Đăng ký thành công. Vui lòng đăng nhập để tiếp tục.';

export default function AuthModal() {
  const { modal, closeAuth, switchMode, signIn, signUp, showNotice, returnTo, setReturnTo } = useAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const fieldRefs = useRef({});
  const pendingBannerRef = useRef('');
  const pendingFocusRef = useRef(null);

  const mode = modal.mode;
  const isRegister = mode === 'register';
  const context = modal.context;

  useEffect(() => {
    if (!modal.open) {
      setValues({ name: '', email: '', password: '', confirm: '' });
      setErrors({});
      setFormError('');
      setShowPassword(false);
      pendingBannerRef.current = '';
      pendingFocusRef.current = null;
    }
  }, [modal.open]);

  useEffect(() => {
    if (!modal.open) return;
    setErrors({});
    setFormError(pendingBannerRef.current || '');
    setShowPassword(false);
    if (pendingBannerRef.current) {
      setValues((current) => ({ ...current, password: '', confirm: '' }));
      pendingFocusRef.current = 'password';
    }
  }, [mode, modal.open]);

  useEffect(() => {
    if (busy || !pendingFocusRef.current) return;
    fieldRefs.current[pendingFocusRef.current]?.focus();
    pendingFocusRef.current = null;
  }, [busy]);

  const dismiss = () => {
    setReturnTo(null);
    closeAuth();
  };

  const finishAuth = (fallbackNotice) => {
    const target = returnTo;
    setReturnTo(null);
    closeAuth();
    if (typeof target === 'string' && target.startsWith('/app')) {
      navigate(target);
      return;
    }
    showNotice(fallbackNotice);
  };

  const change = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setFormError((current) => (resultSuccess(current) ? current : ''));
  };

  const validate = () => {
    const next = {};
    if (isRegister && !values.name.trim()) next.name = 'Vui lòng nhập họ tên.';
    if (!values.email.trim()) next.email = 'Vui lòng nhập email.';
    else if (!EMAIL_PATTERN.test(values.email.trim())) next.email = 'Email chưa đúng định dạng.';
    if (!values.password) next.password = 'Vui lòng nhập mật khẩu.';
    else if (isRegister && values.password.length < 12) next.password = 'Mật khẩu phải có ít nhất 12 ký tự.';
    if (isRegister && values.confirm !== values.password) next.confirm = 'Mật khẩu xác nhận chưa khớp.';
    return next;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const localErrors = validate();
    if (Object.keys(localErrors).length) {
      setErrors(localErrors);
      fieldRefs.current[Object.keys(localErrors)[0]]?.focus();
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      if (isRegister) {
        const result = await signUp({ name: values.name.trim(), email: values.email.trim(), password: values.password });
        if (result?.autoLogin) {
          finishAuth(context?.success || 'Đăng ký thành công. Chào mừng bạn đến EVRide!');
        } else {
          pendingBannerRef.current = REGISTER_SUCCESS_BANNER;
          switchMode('login');
        }
      } else {
        await signIn({ email: values.email.trim(), password: values.password });
        finishAuth(context?.success || 'Đăng nhập thành công. Chào mừng bạn trở lại!');
      }
    } catch (error) {
      const fieldErrors = extractFieldErrors(error);
      const visibleFields = isRegister ? ['name', 'email', 'password', 'confirm'] : ['email', 'password'];
      const visibleErrors = {};
      visibleFields.forEach((key) => { if (fieldErrors[key]) visibleErrors[key] = fieldErrors[key]; });
      if (Object.keys(visibleErrors).length) {
        setErrors(visibleErrors);
        pendingFocusRef.current = Object.keys(visibleErrors)[0];
      } else {
        setFormError(error?.message || 'Không thể hoàn tất. Vui lòng thử lại.');
      }
    } finally {
      setBusy(false);
    }
  };

  const inputProps = (key) => ({
    ref: (node) => { fieldRefs.current[key] = node; },
    id: `auth-${key}`,
    name: key === 'confirm' ? 'confirm_password' : key,
    value: values[key],
    onChange: change(key),
    'aria-invalid': Boolean(errors[key]),
    'aria-describedby': errors[key] ? `auth-${key}-error` : undefined,
    className: 'form-input',
    disabled: busy,
  });

  return (
    <Overlay open={modal.open} onClose={dismiss} label={isRegister ? 'Đăng ký tài khoản EVRide' : 'Đăng nhập EVRide'}>
      <div className="auth-modal">
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{isRegister ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h2>
            <p className="modal-sub">{isRegister ? 'Đăng ký để bắt đầu hành trình xanh cùng EVRide.' : 'Đăng nhập để tiếp tục sử dụng EVRide.'}</p>
          </div>
          <button className="btn btn-icon btn-ghost modal-close" type="button" onClick={dismiss} aria-label="Đóng khung đăng nhập">
            <Icon name="close" size={20} />
          </button>
        </div>

        {context?.message && (
          <div className="modal-context" role="note">
            <Icon name="info" size={18} />
            <span>{context.message}</span>
          </div>
        )}

        <div className="auth-tabs" data-mode={mode} role="tablist" aria-label="Chọn hình thức xác thực">
          <span className="auth-tab-pill" aria-hidden="true" />
          <button className="auth-tab" type="button" role="tab" id="auth-tab-login" aria-controls="auth-panel" aria-selected={!isRegister} onClick={() => switchMode('login')}>Đăng nhập</button>
          <button className="auth-tab" type="button" role="tab" id="auth-tab-register" aria-controls="auth-panel" aria-selected={isRegister} onClick={() => switchMode('register')}>Đăng ký</button>
        </div>

        <form className="auth-form" id="auth-panel" role="tabpanel" aria-labelledby={isRegister ? 'auth-tab-register' : 'auth-tab-login'} key={mode} onSubmit={submit} noValidate>
          {isRegister && (
            <div className="form-field">
              <label className="form-label" htmlFor="auth-name">Họ tên</label>
              <input {...inputProps('name')} type="text" autoComplete="name" placeholder="Nguyễn Văn A…" spellCheck="false" />
              {errors.name && <span className="form-error" id="auth-name-error">{errors.name}</span>}
            </div>
          )}

          <div className="form-field">
            <label className="form-label" htmlFor="auth-email">Email</label>
            <input {...inputProps('email')} type="email" inputMode="email" autoComplete="email" placeholder="ban@email.com…" spellCheck="false" />
            {errors.email && <span className="form-error" id="auth-email-error">{errors.email}</span>}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="auth-password">Mật khẩu</label>
            <div className="password-wrap">
              <input {...inputProps('password')} type={showPassword ? 'text' : 'password'} autoComplete={isRegister ? 'new-password' : 'current-password'} placeholder={isRegister ? 'Ít nhất 12 ký tự…' : 'Nhập mật khẩu…'} />
              <button className="password-toggle" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword}>
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </div>
            {errors.password && <span className="form-error" id="auth-password-error">{errors.password}</span>}
          </div>

          {isRegister && (
            <div className="form-field">
              <label className="form-label" htmlFor="auth-confirm">Xác nhận mật khẩu</label>
              <input {...inputProps('confirm')} type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Nhập lại mật khẩu…" />
              {errors.confirm && <span className="form-error" id="auth-confirm-error">{errors.confirm}</span>}
            </div>
          )}

          {formError && <div className={`form-alert ${resultSuccess(formError) ? 'is-success' : ''}`} role="alert"><Icon name="info" size={17} /> {formError}</div>}

          <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
            {busy ? 'Đang xử lý…' : isRegister ? 'Tạo tài khoản' : 'Đăng nhập'}
            {!busy && <Icon name="arrowRight" size={17} />}
          </button>
        </form>

        <p className="modal-foot">
          {isRegister ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => switchMode(isRegister ? 'login' : 'register')}>
            {isRegister ? 'Đăng nhập ngay' : 'Đăng ký miễn phí'}
          </button>
        </p>
      </div>
    </Overlay>
  );
}

function resultSuccess(message) {
  return typeof message === 'string' && message.startsWith('Đăng ký thành công');
}
