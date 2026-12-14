import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, extractFieldErrors } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

const DOCUMENT_TYPES = [
  { value: 'CCCD', label: 'CCCD' },
  { value: 'PASSPORT', label: 'Hộ chiếu' },
  { value: 'DRIVER_LICENSE', label: 'Bằng lái' },
];

const DOCUMENT_STATUS = {
  PENDING: { label: 'Chờ duyệt', tone: 'warning' },
  VERIFIED: { label: 'Đã xác minh', tone: 'success' },
  REJECTED: { label: 'Bị từ chối', tone: 'danger' },
};

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

function fileIdFromUrl(url) {
  const match = /\/files\/(\d+)\/download/.exec(String(url || ''));
  return match ? match[1] : null;
}

function makeForm(file) {
  const form = new FormData();
  form.append('file', file);
  return form;
}

export default function ProfilePage() {
  const { user, setUser, showNotice, signOut, openAuth } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState('profile');
  const objectUrlRef = useRef(null);

  const [name, setName] = useState(user?.name || '');
  const [profileErrors, setProfileErrors] = useState({});
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileFocus, setProfileFocus] = useState(null);
  const nameRef = useRef(null);

  const [documents, setDocuments] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState(null);
  const [docType, setDocType] = useState('CCCD');
  const [docNumber, setDocNumber] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [frontFile, setFrontFile] = useState(null);
  const [backFile, setBackFile] = useState(null);
  const [uploaded, setUploaded] = useState({ front: null, back: null });
  const [uploadErrors, setUploadErrors] = useState({});
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadStage, setUploadStage] = useState('');

  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [passErrors, setPassErrors] = useState({});
  const [passBusy, setPassBusy] = useState(false);
  const [passFocus, setPassFocus] = useState(null);
  const currentRef = useRef(null);
  const newRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => { setName(user?.name || ''); }, [user?.name]);

  useEffect(() => {
    if (!profileBusy && profileFocus) {
      nameRef.current?.focus();
      setProfileFocus(null);
    }
  }, [profileBusy, profileFocus]);

  useEffect(() => {
    if (!passBusy && passFocus) {
      const refs = { current_password: currentRef, new_password: newRef, confirm_password: confirmRef };
      refs[passFocus]?.current?.focus();
      setPassFocus(null);
    }
  }, [passBusy, passFocus]);

  useEffect(() => {
    const controller = new AbortController();
    setDocsLoading(true);
    api.getDocuments({ page: 1, page_size: 100 }, { signal: controller.signal })
      .then(({ data }) => { setDocuments(data || []); setDocsError(null); setDocsLoading(false); })
      .catch((error) => { if (error?.name !== 'AbortError') { setDocsError(error); setDocsLoading(false); } });
    return () => controller.abort();
  }, []);

  useEffect(() => () => { if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current); }, []);

  const saveProfile = async (event) => {
    event.preventDefault();
    if (profileBusy) return;
    setProfileErrors({});
    const trimmed = name.trim();
    if (!trimmed) {
      setProfileErrors({ name: 'Vui lòng nhập họ tên.' });
      nameRef.current?.focus();
      return;
    }
    setProfileBusy(true);
    try {
      const { data } = await api.updateMe({ name: trimmed });
      setUser(data);
      setName(data?.name || trimmed);
      showNotice('Đã cập nhật hồ sơ.');
    } catch (error) {
      const fields = extractFieldErrors(error);
      if (Object.keys(fields).length) {
        setProfileErrors(fields);
        if (fields.name) setProfileFocus('name');
      } else {
        showNotice(error?.message || 'Không thể cập nhật hồ sơ.');
      }
    } finally {
      setProfileBusy(false);
    }
  };

  const onPickFile = (key) => (event) => {
    const file = event.target.files?.[0] || null;
    const errorKey = key === 'front' ? 'front_file_id' : 'back_file_id';
    setUploadErrors((current) => ({ ...current, [errorKey]: undefined }));
    if (!file) {
      if (key === 'front') setFrontFile(null); else setBackFile(null);
      return;
    }
    if (!ALLOWED_MIME.includes(file.type)) {
      setUploadErrors((current) => ({ ...current, [errorKey]: 'Chỉ nhận JPEG, PNG hoặc WebP.' }));
      return;
    }
    if (file.size > MAX_FILE_SIZE || file.size === 0) {
      setUploadErrors((current) => ({ ...current, [errorKey]: 'Tệp phải từ 1 byte đến 10 MB.' }));
      return;
    }
    if (key === 'front') setFrontFile(file); else setBackFile(file);
  };

  const submitDocument = async (event) => {
    event.preventDefault();
    if (uploadBusy) return;
    const local = {};
    if (!docNumber.trim()) local.document_number = 'Vui lòng nhập số giấy tờ.';
    if (!frontFile && !uploaded.front) local.front_file_id = 'Vui lòng chọn ảnh mặt trước.';
    if (!backFile && !uploaded.back) local.back_file_id = 'Vui lòng chọn ảnh mặt sau.';
    if (Object.keys(local).length) { setUploadErrors(local); return; }

    setUploadBusy(true);
    setUploadStage('');
    try {
      let front = uploaded.front;
      let back = uploaded.back;
      if (!front) {
        setUploadStage('Đang tải ảnh mặt trước…');
        const result = await api.uploadFile(makeForm(frontFile));
        front = String(result.data.file_id);
        setUploaded((current) => ({ ...current, front }));
      }
      if (!back) {
        setUploadStage('Đang tải ảnh mặt sau…');
        const result = await api.uploadFile(makeForm(backFile));
        back = String(result.data.file_id);
        setUploaded((current) => ({ ...current, back }));
      }
      setUploadStage('Đang lưu giấy tờ…');
      await api.createDocument({
        document_type: docType,
        document_number: docNumber.trim(),
        front_file_id: front,
        back_file_id: back,
        ...(birthDate ? { birth_date: birthDate } : {}),
        ...(expiresOn ? { expires_on: expiresOn } : {}),
      });
      setUploaded({ front: null, back: null });
      setDocNumber(''); setBirthDate(''); setExpiresOn(''); setFrontFile(null); setBackFile(null);
      setUploadErrors({});
      showNotice('Đã nộp giấy tờ. Trạng thái sẽ chuyển sang Chờ duyệt.');
      const { data } = await api.getDocuments({ page: 1, page_size: 100 });
      setDocuments(data || []);
    } catch (error) {
      const fields = extractFieldErrors(error);
      if (Object.keys(fields).length) setUploadErrors(fields);
      else showNotice(error?.message || 'Không thể nộp giấy tờ. Ảnh đã tải sẽ được giữ để thử lại.');
    } finally {
      setUploadBusy(false);
      setUploadStage('');
    }
  };

  const closePreview = () => {
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null; }
    setPreview(null);
  };

  const openDocumentFile = async (doc, side) => {
    setPreviewLoading(true);
    try {
      const { data } = await api.getDocumentSensitive(doc.id);
      const key = side === 'front' ? 'front_download_url' : 'back_download_url';
      const fileId = fileIdFromUrl(data?.[key]);
      if (!fileId) { showNotice('Giấy tờ này chưa có ảnh để xem.'); return; }
      const file = await api.downloadFile(fileId);
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = URL.createObjectURL(file.blob);
      setPreview({ url: objectUrlRef.current, filename: file.filename, contentType: file.contentType, side });
    } catch (error) {
      showNotice(error?.message || 'Không tải được ảnh giấy tờ.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const submitPassword = async (event) => {
    event.preventDefault();
    if (passBusy) return;
    setPassErrors({});
    const local = {};
    if (!currentPassword) local.current_password = 'Vui lòng nhập mật khẩu hiện tại.';
    if (!newPassword) local.new_password = 'Vui lòng nhập mật khẩu mới.';
    else if (newPassword.length < 12) local.new_password = 'Mật khẩu mới phải có ít nhất 12 ký tự.';
    if (confirmPassword !== newPassword) local.confirm_password = 'Mật khẩu xác nhận chưa khớp.';
    if (Object.keys(local).length) {
      setPassErrors(local);
      setPassFocus(Object.keys(local)[0]);
      return;
    }
    setPassBusy(true);
    try {
      await api.changePassword({ current_password: currentPassword, new_password: newPassword });
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      showNotice('Đã đổi mật khẩu. Vui lòng đăng nhập lại.');
      try { await signOut(); } catch { /* backend already revoked the session */ }
      openAuth({ mode: 'login', context: { message: 'Mật khẩu đã được thay đổi. Vui lòng đăng nhập lại để tiếp tục.' } });
      navigate('/');
    } catch (error) {
      const fields = extractFieldErrors(error);
      const visible = {};
      ['current_password', 'new_password'].forEach((key) => { if (fields[key]) visible[key] = fields[key]; });
      if (Object.keys(visible).length) {
        setPassErrors(visible);
        setPassFocus(Object.keys(visible)[0]);
      } else {
        showNotice(error?.message || 'Không thể đổi mật khẩu.');
      }
    } finally {
      setPassBusy(false);
    }
  };

  return (
    <div className="customer-page">
      <header className="customer-page-head">
        <h1>Hồ sơ & giấy tờ</h1>
        <p>Quản lý thông tin cá nhân, giấy tờ xác minh và mật khẩu đăng nhập.</p>
      </header>

      <div className="customer-tabs" role="tablist" aria-label="Quản lý tài khoản">
        <button type="button" role="tab" aria-selected={tab === 'profile'} className={tab === 'profile' ? 'is-active' : ''} onClick={() => setTab('profile')}><Icon name="user" size={17} /> Thông tin cá nhân</button>
        <button type="button" role="tab" aria-selected={tab === 'documents'} className={tab === 'documents' ? 'is-active' : ''} onClick={() => setTab('documents')}><Icon name="idCard" size={17} /> Giấy tờ xác minh</button>
        <button type="button" role="tab" aria-selected={tab === 'password'} className={tab === 'password' ? 'is-active' : ''} onClick={() => setTab('password')}><Icon name="key" size={17} /> Đổi mật khẩu</button>
      </div>

      {tab === 'profile' && (
        <section key="profile" className="customer-card profile-card ev-enter" role="tabpanel">
          <h2>Thông tin cá nhân</h2>
          <form onSubmit={saveProfile} noValidate>
            <div className="customer-form-field">
              <label htmlFor="profile-name">Họ tên</label>
              <input ref={nameRef} id="profile-name" name="name" value={name} onChange={(e) => { setName(e.target.value); setProfileErrors({}); }} autoComplete="name" aria-invalid={Boolean(profileErrors.name)} />
              {profileErrors.name && <span className="customer-field-error">{profileErrors.name}</span>}
            </div>
            <div className="customer-form-field">
              <label htmlFor="profile-email">Email</label>
              <input id="profile-email" value={user?.email || ''} readOnly disabled />
              <small>Email không thể thay đổi trong V1.</small>
            </div>
            <button className="customer-save" type="submit" disabled={profileBusy}>{profileBusy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
          </form>
        </section>
      )}

      {tab === 'documents' && (
        <section key="documents" className="customer-tab-panel ev-enter" role="tabpanel">
          <div className="customer-card">
            <h2>Giấy tờ đã nộp</h2>
            {docsLoading && <p className="customer-muted">Đang tải danh sách giấy tờ…</p>}
            {docsError && <div className="customer-alert" role="alert">{docsError.message || 'Không tải được danh sách giấy tờ.'}</div>}
            {!docsLoading && !docsError && documents.length === 0 && <p className="customer-muted">Bạn chưa nộp giấy tờ nào.</p>}
            <div className="customer-doc-list ev-stagger">
              {documents.map((doc) => {
                const status = DOCUMENT_STATUS[doc.verified_status] || { label: doc.verified_status, tone: 'neutral' };
                return (
                  <article className="customer-doc-item" key={doc.id}>
                    <div className="customer-doc-main">
                      <strong>{DOCUMENT_TYPES.find((type) => type.value === doc.document_type)?.label || doc.document_type}</strong>
                      <span className={`customer-status-badge tone-${status.tone}`}>{status.label}</span>
                      <span className="customer-doc-number">{doc.document_number_masked}</span>
                    </div>
                    <div className="customer-doc-actions">
                      <button type="button" disabled={previewLoading} onClick={() => openDocumentFile(doc, 'front')}><Icon name="eye" size={15} /> Mặt trước</button>
                      <button type="button" disabled={previewLoading} onClick={() => openDocumentFile(doc, 'back')}><Icon name="eye" size={15} /> Mặt sau</button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="customer-card">
            <h2>Nộp giấy tờ mới</h2>
            <form onSubmit={submitDocument} noValidate>
              <div className="customer-form-row">
                <div className="customer-form-field">
                  <label htmlFor="doc-type">Loại giấy tờ</label>
                  <select id="doc-type" value={docType} onChange={(e) => setDocType(e.target.value)}>
                    {DOCUMENT_TYPES.map((type) => <option value={type.value} key={type.value}>{type.label}</option>)}
                  </select>
                </div>
                <div className="customer-form-field">
                  <label htmlFor="doc-number">Số giấy tờ</label>
                  <input id="doc-number" name="document_number" value={docNumber} onChange={(e) => { setDocNumber(e.target.value); setUploadErrors((c) => ({ ...c, document_number: undefined })); }} />
                  {uploadErrors.document_number && <span className="customer-field-error">{uploadErrors.document_number}</span>}
                </div>
              </div>
              <div className="customer-form-row">
                <div className="customer-form-field">
                  <label htmlFor="doc-birth">Ngày sinh (nếu có)</label>
                  <input id="doc-birth" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
                </div>
                <div className="customer-form-field">
                  <label htmlFor="doc-expiry">Hạn hiệu lực (nếu có)</label>
                  <input id="doc-expiry" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
                </div>
              </div>
              <div className="customer-form-row">
                <div className="customer-form-field">
                  <label htmlFor="doc-front">Ảnh mặt trước <small>(JPEG/PNG/WebP, ≤10 MB)</small></label>
                  <input id="doc-front" type="file" accept="image/jpeg,image/png,image/webp" onChange={onPickFile('front')} />
                  {uploaded.front && <small className="customer-ok">Ảnh đã tải, không cần chọn lại nếu retry.</small>}
                  {uploadErrors.front_file_id && <span className="customer-field-error">{uploadErrors.front_file_id}</span>}
                </div>
                <div className="customer-form-field">
                  <label htmlFor="doc-back">Ảnh mặt sau <small>(JPEG/PNG/WebP, ≤10 MB)</small></label>
                  <input id="doc-back" type="file" accept="image/jpeg,image/png,image/webp" onChange={onPickFile('back')} />
                  {uploaded.back && <small className="customer-ok">Ảnh đã tải, không cần chọn lại nếu retry.</small>}
                  {uploadErrors.back_file_id && <span className="customer-field-error">{uploadErrors.back_file_id}</span>}
                </div>
              </div>
              {uploadStage && <p className="customer-muted" role="status">{uploadStage}</p>}
              <button className="customer-save" type="submit" disabled={uploadBusy}><Icon name="upload" size={16} /> {uploadBusy ? 'Đang nộp…' : 'Nộp giấy tờ'}</button>
            </form>
          </div>
        </section>
      )}

      {tab === 'password' && (
        <section key="password" className="customer-card profile-card ev-enter" role="tabpanel">
          <h2>Đổi mật khẩu</h2>
          <p className="customer-muted">Sau khi đổi, hệ thống thu hồi phiên hiện tại và yêu cầu đăng nhập lại.</p>
          <form onSubmit={submitPassword} noValidate>
            <div className="customer-form-field">
              <label htmlFor="current-password">Mật khẩu hiện tại</label>
              <div className="customer-password-wrap">
                <input ref={currentRef} id="current-password" name="current_password" type={showPasswords ? 'text' : 'password'} autoComplete="current-password" value={currentPassword} onChange={(e) => { setCurrentPassword(e.target.value); setPassErrors((c) => ({ ...c, current_password: undefined })); }} />
                {passErrors.current_password && <span className="customer-field-error">{passErrors.current_password}</span>}
              </div>
            </div>
            <div className="customer-form-field">
              <label htmlFor="new-password">Mật khẩu mới</label>
              <input ref={newRef} id="new-password" name="new_password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setPassErrors((c) => ({ ...c, new_password: undefined })); }} />
              {passErrors.new_password && <span className="customer-field-error">{passErrors.new_password}</span>}
            </div>
            <div className="customer-form-field">
              <label htmlFor="confirm-password">Xác nhận mật khẩu mới</label>
              <input ref={confirmRef} id="confirm-password" name="confirm_password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setPassErrors((c) => ({ ...c, confirm_password: undefined })); }} />
              {passErrors.confirm_password && <span className="customer-field-error">{passErrors.confirm_password}</span>}
            </div>
            <label className="customer-check"><input type="checkbox" checked={showPasswords} onChange={(e) => setShowPasswords(e.target.checked)} /> Hiện mật khẩu</label>
            <button className="customer-save" type="submit" disabled={passBusy}><Icon name="key" size={16} /> {passBusy ? 'Đang đổi…' : 'Đổi mật khẩu'}</button>
          </form>
        </section>
      )}

      {preview && (
        <div className="customer-preview-layer" role="presentation">
          <button className="customer-preview-backdrop" type="button" aria-label="Đóng xem trước" onClick={closePreview} />
          <div className="customer-preview" role="dialog" aria-modal="true" aria-label={`Xem trước ${preview.filename}`}>
            <div className="customer-preview-head">
              <strong>{preview.filename}</strong>
              <button type="button" onClick={closePreview} aria-label="Đóng"><Icon name="close" size={19} /></button>
            </div>
            {preview.contentType.startsWith('image/')
              ? <img src={preview.url} alt={`Ảnh ${preview.side === 'front' ? 'mặt trước' : 'mặt sau'} của giấy tờ`} />
              : <a href={preview.url} download={preview.filename}>Tải xuống {preview.filename}</a>}
            <a className="customer-secondary-link" href={preview.url} download={preview.filename}><Icon name="download" size={16} /> Tải xuống</a>
          </div>
        </div>
      )}
    </div>
  );
}
