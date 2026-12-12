import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Overlay } from '../../lib/overlay.jsx';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTER_SUCCESS_BANNER = 'Đăng ký thành công. Vui lòng đăng nhập để tiếp tục.';

// 20-column pixel grid sweeping bottom-to-top as ONE horizontal front.
// Row count is derived from the measured card aspect ratio at success time
// (17-22 rows, ~square cells). Delay depends on the row only:
//   delay = ((rows - 1 - row) / rows) * WIPE_SWEEP_MS   (bottom row first)
// plus a small hash jitter (0..WIPE_JITTER_MS, never column-correlated), so
// pixels pop in a random ragged order while the front clearly rises.
const PIXELS_COLS = 20;
const WIPE_SWEEP_MS = 420;
const WIPE_JITTER_MS = 36;
function pixelHash(row, col) {
  let h = (row * 374761393 + col * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function buildPixelDelays(rows) {
  return Array.from({ length: PIXELS_COLS * rows }, (_, index) => {
    const row = Math.floor(index / PIXELS_COLS);
    const col = index % PIXELS_COLS;
    return ((rows - 1 - row) / rows) * WIPE_SWEEP_MS + pixelHash(row, col) * WIPE_JITTER_MS;
  });
}

export default function AuthModal() {
  const { modal, closeAuth, switchMode, signIn, signUp, showNotice, returnTo, setReturnTo } = useAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | submitting | error | success_wipe | closing
  const [successText, setSuccessText] = useState('');
  const [successSub, setSuccessSub] = useState('');
  const [wipeRows, setWipeRows] = useState(20);
  const [showPassword, setShowPassword] = useState(false);
  const modalRef = useRef(null);
  const fieldRefs = useRef({});
  const pendingBannerRef = useRef('');
  const pendingFocusRef = useRef(null);
  const timersRef = useRef([]);

  const mode = modal.mode;
  const isRegister = mode === 'register';
  const context = modal.context;
  const busy = phase === 'submitting';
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
      setErrors({});
      setFormError('');
      setShowPassword(false);
      pendingBannerRef.current = '';
      pendingFocusRef.current = null;
    }
  }, [modal.open]);

  useEffect(() => {
    if (!modal.open) return;
    setPhase('idle');
    setErrors({});
    setFormError(pendingBannerRef.current || '');
    setShowPassword(false);
    if (pendingBannerRef.current) {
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

  const changeMode = (next) => {
    if (locked) return;
    setPhase('idle');
    switchMode(next);
  };

  const change = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setFormError((current) => (resultSuccess(current) ? current : ''));
    setPhase((current) => (current === 'error' ? 'idle' : current));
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

  const submit = async (event) => {
    event.preventDefault();
    if (locked) return;
    const localErrors = validate();
    if (Object.keys(localErrors).length) {
      setErrors(localErrors);
      setPhase('error');
      fieldRefs.current[Object.keys(localErrors)[0]]?.focus();
      return;
    }
    setPhase('submitting');
    setFormError('');
    try {
      if (isRegister) {
        const result = await signUp({ name: values.name.trim(), email: values.email.trim(), password: values.password });
        if (result?.autoLogin) {
          const notice = context?.success || 'Đã tạo tài khoản. Chọn trạm rồi bấm Giữ xe này để đặt xe.';
          succeed('Tạo tài khoản xong', 'Tài khoản đã sẵn sàng để giữ xe.', () => completeAuth(notice));
        } else {
          succeed('Tạo tài khoản xong', 'Đăng nhập lại để tiếp tục.', () => {
            pendingBannerRef.current = REGISTER_SUCCESS_BANNER;
            switchMode('login');
          });
        }
      } else {
        await signIn({ email: values.email.trim(), password: values.password });
        const notice = context?.success || 'Đã đăng nhập. Chọn trạm rồi bấm Giữ xe này để đặt xe.';
        succeed('Đăng nhập thành công', 'Đang vào tài khoản của bạn.', () => completeAuth(notice));
      }
    } catch (error) {
      setPhase('error');
      const fieldErrors = error?.fieldErrors ?? {};
      const visibleFields = isRegister ? ['name', 'email', 'password'] : ['email', 'password'];
      const visibleErrors = {};
      // Backend validators may return raw English messages (email-validator);
      // surface a plain Vietnamese message for the format case instead.
      const localizeFieldError = (key, message) => (
        key === 'email' && /email/i.test(message) ? 'Email chưa đúng định dạng.' : message
      );
      visibleFields.forEach((key) => { if (fieldErrors[key]) visibleErrors[key] = localizeFieldError(key, fieldErrors[key]); });
      if (Object.keys(visibleErrors).length) {
        setErrors(visibleErrors);
        pendingFocusRef.current = Object.keys(visibleErrors)[0];
      } else if (isRegister && (error?.status === 409 || error?.code === 'EMAIL_EXISTS')) {
        setErrors({ email: 'Email này đã có tài khoản. Đăng nhập hoặc dùng email khác.' });
        pendingFocusRef.current = 'email';
      } else if (error?.status === 401 && !isRegister) {
        setFormError('Email hoặc mật khẩu chưa đúng. Kiểm tra lại rồi thử lại.');
        pendingFocusRef.current = 'password';
      } else if (error?.status === 422) {
        setFormError('Thông tin chưa hợp lệ. Kiểm tra lại các trường đã đánh dấu.');
      } else {
        setFormError(error?.message || 'Không thể hoàn tất. Vui lòng thử lại.');
      }
    } finally {
      setPhase((current) => (current === 'submitting' ? 'idle' : current));
    }
  };

  const inputProps = (key) => ({
    ref: (node) => { fieldRefs.current[key] = node; },
    id: `auth-${key}`,
    name: key,
    value: values[key],
    onChange: change(key),
    'aria-invalid': Boolean(errors[key]),
    'aria-describedby': errors[key] ? `auth-${key}-error` : undefined,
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
              <button className="password-toggle" type="button" disabled={locked} onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={showPassword}>
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </div>
            {errors.password && <span className="form-error" id="auth-password-error">{errors.password}</span>}
          </div>

          {formError && <div className={`form-alert ${resultSuccess(formError) ? 'is-success' : ''}`} role="alert"><Icon name="info" size={17} /> {formError}</div>}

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

function resultSuccess(message) {
  return typeof message === 'string' && message.startsWith('Đăng ký thành công');
}
