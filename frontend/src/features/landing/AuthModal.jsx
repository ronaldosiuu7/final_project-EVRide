import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { useSubmit } from '../../lib/useSubmit.js';
import { buildPixelDelays, PIXELS_COLS } from './authWipe.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTER_SUCCESS_BANNER = 'Đăng ký thành công. Vui lòng đăng nhập để tiếp tục.';

export default function AuthModal() {
  const { modal, closeAuth, switchMode, signIn, signUp, showNotice, returnTo, setReturnTo } = useAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  // Banner notices carry their tone explicitly ({tone:'success'|'error',text});
  // success is never detected by sniffing the message text.
  const [banner, setBanner] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | success_wipe | closing
  const [successText, setSuccessText] = useState('');
  const [successSub, setSuccessSub] = useState('');
  const [wipeRows, setWipeRows] = useState(20);
  const [showPassword, setShowPassword] = useState(false);
  const modalRef = useRef(null);
  const fieldRefs = useRef({});
  const pendingBannerRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const timersRef = useRef([]);

  const isRegisterMode = modal.mode === 'register';
  const authForm = useSubmit(
    async () => {
      if (isRegisterMode) {
        const result = await signUp({ name: values.name.trim(), email: values.email.trim(), password: values.password });
        return { type: 'register', result };
      }
      await signIn({ email: values.email.trim(), password: values.password });
      return { type: 'login' };
    },
    {
      onSuccess: (outcome) => {
        if (outcome.type === 'register') {
          if (outcome.result?.autoLogin) {
            const notice = context?.success || 'Đã tạo tài khoản. Chọn trạm rồi bấm Giữ xe này để đặt xe.';
            succeed('Tạo tài khoản xong', 'Tài khoản đã sẵn sàng để giữ xe.', () => completeAuth(notice));
          } else {
            succeed('Tạo tài khoản xong', 'Đăng nhập lại để tiếp tục.', () => {
              pendingBannerRef.current = { tone: 'success', text: REGISTER_SUCCESS_BANNER };
              switchMode('login');
            });
          }
        } else {
          const notice = context?.success || 'Đã đăng nhập. Chọn trạm rồi bấm Giữ xe này để đặt xe.';
          succeed('Đăng nhập thành công', 'Đang vào tài khoản của bạn.', () => completeAuth(notice));
        }
      },
      messageForError: (error, fields) => {
        const visibleFields = isRegisterMode ? ['name', 'email', 'password'] : ['email', 'password'];
        const visibleErrors = {};
        // Backend validators may return raw English messages (email-validator);
        // surface a plain Vietnamese message for the format case instead.
        const localizeFieldError = (key, message) => (
          key === 'email' && /email/i.test(message) ? 'Email chưa đúng định dạng.' : message
        );
        visibleFields.forEach((key) => { if (fields[key]) visibleErrors[key] = localizeFieldError(key, fields[key]); });
        if (Object.keys(visibleErrors).length) {
          authForm.setFieldErrors(visibleErrors);
          pendingFocusRef.current = Object.keys(visibleErrors)[0];
          return null;
        }
        if (isRegisterMode && (error?.status === 409 || error?.code === 'EMAIL_EXISTS')) {
          authForm.setFieldErrors({ email: 'Email này đã có tài khoản. Đăng nhập hoặc dùng email khác.' });
          pendingFocusRef.current = 'email';
          return null;
        }
        if (error?.status === 401 && !isRegisterMode) {
          pendingFocusRef.current = 'password';
          return 'Email hoặc mật khẩu chưa đúng. Kiểm tra lại rồi thử lại.';
        }
        if (error?.status === 422) {
          return 'Thông tin chưa hợp lệ. Kiểm tra lại các trường đã đánh dấu.';
        }
        return error?.message || 'Không thể hoàn tất. Vui lòng thử lại.';
      },
    },
  );

  const mode = modal.mode;
  const isRegister = mode === 'register';
  const context = modal.context;
  const busy = authForm.busy;
  const locked = busy || phase === 'success_wipe' || phase === 'closing';
  const wiping = phase === 'success_wipe' || phase === 'closing';

  const later = (fn, ms) => { timersRef.current.push(setTimeout(fn, ms)); };
  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  useEffect(() => clearTimers, []);

  useEffect(() => {
    if (!modal.open) {
      clearTimers();
      setPhase('idle');
      setValues({ name: '', email: '', password: '' });
      authForm.setFieldErrors({});
      setBanner(null);
      setShowPassword(false);
      pendingBannerRef.current = null;
      pendingFocusRef.current = null;
    }
  }, [modal.open]);

  useEffect(() => {
    if (!modal.open) return;
    setPhase('idle');
    authForm.setFieldErrors({});
    setBanner(pendingBannerRef.current);
    setShowPassword(false);
    if (pendingBannerRef.current) {
      pendingBannerRef.current = null;
      setValues((current) => ({ ...current, password: '' }));
      pendingFocusRef.current = 'password';
    }
  }, [mode, modal.open]);

  useEffect(() => {
    if (busy || !pendingFocusRef.current) return;
    fieldRefs.current[pendingFocusRef.current]?.focus();
    pendingFocusRef.current = null;
  }, [busy]);

  const dismiss = () => {
    if (locked) return;
    clearTimers();
    setReturnTo(null);
    closeAuth();
  };

  const completeAuth = (fallbackNotice) => {
    const target = returnTo;
    setReturnTo(null);
    closeAuth();
    if (typeof target === 'string' && (target === '/app' || target.startsWith('/app/') || target.startsWith('/app?') || target.startsWith('/app#'))) {
      navigate(target);
      return;
    }
    showNotice(fallbackNotice);
  };

  const succeed = (text, sub, complete) => {
    setSuccessText(text);
    setSuccessSub(sub);
    const box = modalRef.current?.getBoundingClientRect();
    if (box && box.width > 0) {
      const rows = Math.round(box.height / (box.width / PIXELS_COLS));
      setWipeRows(Math.min(22, Math.max(17, Number.isFinite(rows) && rows > 0 ? rows : 20)));
    }
    setPhase('success_wipe');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    later(() => {
      setPhase('closing');
      later(() => {
        setPhase('idle');
        complete();
      }, reduced ? 60 : 200);
    }, reduced ? 180 : 1150);
  };

  const pixelDelays = useMemo(() => buildPixelDelays(wipeRows), [wipeRows]);
  const displayBanner = banner ?? (authForm.formError ? { tone: 'error', text: authForm.formError } : null);

  const changeMode = (next) => {
    if (locked) return;
    setPhase('idle');
    switchMode(next);
  };

  const change = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    authForm.setFieldErrors((current) => ({ ...current, [key]: undefined }));
    setBanner((current) => (current?.tone === 'success' ? current : null));
  };

  const validate = () => {
    const next = {};
    if (isRegister && !values.name.trim()) next.name = 'Vui lòng nhập họ tên.';
    if (!values.email.trim()) next.email = 'Vui lòng nhập email.';
    else if (!EMAIL_PATTERN.test(values.email.trim())) next.email = 'Email chưa đúng định dạng.';
    if (!values.password) next.password = 'Vui lòng nhập mật khẩu.';
    else if (isRegister && values.password.length < 12) next.password = 'Mật khẩu phải có ít nhất 12 ký tự.';
    return next;
  };

  const submit = (event) => {
    event.preventDefault();
    if (locked) return undefined;
    const localErrors = validate();
    if (Object.keys(localErrors).length) {
      authForm.setFieldErrors(localErrors);
      fieldRefs.current[Object.keys(localErrors)[0]]?.focus();
      return undefined;
    }
    setBanner(null);
    return authForm.submit();
  };

  const inputProps = (key) => ({
    ref: (node) => { fieldRefs.current[key] = node; },
    id: `auth-${key}`,
    name: key,
    value: values[key],
    onChange: change(key),
    'aria-invalid': Boolean(authForm.fieldErrors[key]),
    'aria-describedby': authForm.fieldErrors[key] ? `auth-${key}-error` : undefined,
    className: 'form-input',
    disabled: locked,
  });

  return (
    <Overlay open={modal.open} onClose={dismiss} className={`auth-panel${phase === 'closing' ? ' is-closing' : ''}`} label={isRegister ? 'Đăng ký tài khoản EVRide' : 'Đăng nhập EVRide'}>
      <div className={`auth-modal${wiping ? ' is-wiping' : ''}`} ref={modalRef}>
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{isRegister ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h2>
            <p className="modal-sub">{isRegister ? 'Tạo tài khoản để giữ xe. Trước lần thuê đầu tiên, xác thực giấy tờ 2 bước trong mục hồ sơ.' : 'Đăng nhập để lưu mã ưu đãi và tiếp tục đặt xe.'}</p>
          </div>
          <button className="btn btn-icon btn-ghost modal-close" type="button" onClick={dismiss} disabled={locked} aria-label="Đóng khung đăng nhập">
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
          <button className="auth-tab" type="button" role="tab" id="auth-tab-login" aria-controls="auth-panel" aria-selected={!isRegister} disabled={locked} onClick={() => changeMode('login')}>Đăng nhập</button>
          <button className="auth-tab" type="button" role="tab" id="auth-tab-register" aria-controls="auth-panel" aria-selected={isRegister} disabled={locked} onClick={() => changeMode('register')}>Đăng ký</button>
        </div>

        <form className={`auth-form${busy ? ' is-submitting' : ''}`} id="auth-panel" role="tabpanel" aria-labelledby={isRegister ? 'auth-tab-register' : 'auth-tab-login'} key={mode} onSubmit={submit} noValidate>
          {isRegister && (
            <div className="form-field">
              <label className="form-label" htmlFor="auth-name">Họ tên</label>
              <input {...inputProps('name')} type="text" autoComplete="name" placeholder="Nguyễn Văn A…" spellCheck="false" />
              {authForm.fieldErrors.name && <span className="form-error" id="auth-name-error">{authForm.fieldErrors.name}</span>}
            </div>
          )}

          <div className="form-field">
            <label className="form-label" htmlFor="auth-email">Email</label>
            <input {...inputProps('email')} type="email" inputMode="email" autoComplete="email" placeholder="ban@email.com…" spellCheck="false" />
            {authForm.fieldErrors.email && <span className="form-error" id="auth-email-error">{authForm.fieldErrors.email}</span>}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="auth-password">Mật khẩu</label>
            <div className="password-wrap">
              <input {...inputProps('password')} type={showPassword ? 'text' : 'password'} autoComplete={isRegister ? 'new-password' : 'current-password'} placeholder={isRegister ? 'Ít nhất 12 ký tự…' : 'Nhập mật khẩu…'} />
              <button className="password-toggle" type="button" disabled={locked} onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword}>
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </div>
            {authForm.fieldErrors.password && <span className="form-error" id="auth-password-error">{authForm.fieldErrors.password}</span>}
          </div>

          {displayBanner && <div className={`form-alert ${displayBanner.tone === 'success' ? 'is-success' : ''}`} role={displayBanner.tone === 'error' ? 'alert' : 'status'}><Icon name="info" size={17} /> {displayBanner.text}</div>}

          <div className="auth-actions">
            <button className="btn btn-primary auth-submit" type="submit" disabled={locked} aria-busy={busy}>
              <span className={`auth-submit-content${busy ? ' is-hidden' : ''}`}>
                {isRegister ? 'Tạo tài khoản' : 'Đăng nhập'}
                <Icon name="arrowRight" size={17} />
              </span>
              <span className="auth-spinner" aria-hidden="true" />
            </button>
          </div>
        </form>

        <p className="modal-foot">
          {isRegister ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
          <button className="btn btn-ghost btn-sm" type="button" disabled={locked} onClick={() => changeMode(isRegister ? 'login' : 'register')}>
            {isRegister ? 'Đăng nhập ngay' : 'Đăng ký miễn phí'}
          </button>
        </p>

        {wiping && (
          <div className="auth-wipe" role="status">
            <div className="auth-wipe-grid" aria-hidden="true" style={{ gridTemplateRows: `repeat(${wipeRows}, 1fr)` }}>
              {pixelDelays.map((delay, index) => (
                <span key={index} style={{ animationDelay: `${delay}ms` }} />
              ))}
            </div>
            <span className="auth-echo auth-echo-1" aria-hidden="true" />
            <span className="auth-echo auth-echo-2" aria-hidden="true" />
            <div className="auth-wipe-badge">
              <span className="auth-wipe-check"><Icon name="check" size={26} /></span>
              <p>{successText}</p>
              {successSub && <span className="auth-wipe-sub">{successSub}</span>}
            </div>
          </div>
        )}
      </div>
    </Overlay>
  );
}
