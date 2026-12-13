import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useFocusFirstError, useSubmit } from '../../lib/useSubmit.js';
import { useDocuments } from '../../lib/customerResources.js';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';
import { kycStage } from './shared.jsx';
import DocumentsTab from './DocumentsTab.jsx';
import PasswordTab from './PasswordTab.jsx';

export { UPLOAD_STAGE_LABELS, UPLOAD_STAGE_PROGRESS } from './DocumentsTab.jsx';

export default function ProfilePage() {
  const { user, setUser, showNotice, signOut, openAuth } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab = ['profile', 'documents', 'password'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'profile';
  const [tab, setTab] = useState(initialTab);
  const [name, setName] = useState(user?.name || '');
  const nameRef = useRef(null);

  const docsQuery = useDocuments();
  const documents = docsQuery.data ?? [];
  useEffect(() => { setName(user?.name || ''); }, [user?.name]);

  const profileForm = useSubmit(
    async () => (await api.updateMe({ name: name.trim() })).data,
    {
      onSuccess: (data) => {
        setUser(data);
        setName(data?.name || name.trim());
        showNotice('Đã cập nhật hồ sơ.');
      },
      messageForError: (error, fields) => {
        if (Object.keys(fields).length) return null;
        showNotice(error?.message || 'Không thể cập nhật hồ sơ.');
        return null;
      },
    },
  );
  useFocusFirstError(profileForm.fieldErrors, profileForm.busy, { name: nameRef });
  const saveProfile = (event) => {
    event.preventDefault();
    if (!name.trim()) {
      profileForm.setFieldErrors({ name: 'Vui lòng nhập họ tên.' });
      return undefined;
    }
    return profileForm.submit();
  };

  const kyc = kycStage(documents);
  const kycRejected = documents.some((doc) => doc.verified_status === 'REJECTED');
  const kycStepIndex = kyc.verified || kyc.pending ? 2 : documents.length ? 1 : 0;
  const kycSteps = [
    'Thông tin cá nhân',
    'Giấy tờ mặt trước/sau',
    kyc.verified ? 'Đã xác minh' : kyc.pending ? 'Chờ duyệt' : kycRejected ? 'Bị từ chối — cần nộp lại' : 'Xác minh giấy tờ',
  ];

  return (
    <div className="customer-page">
      <header className="customer-page-head">
        <h1>Hồ sơ & giấy tờ</h1>
        <p>Quản lý thông tin cá nhân, giấy tờ xác minh và mật khẩu đăng nhập</p>
      </header>

      <ol className="kyc-steps" aria-label="Tiến trình xác minh giấy tờ">
        {kycSteps.map((label, index) => (
          <li key={label} className={index < kycStepIndex ? 'is-done' : index === kycStepIndex ? 'is-active' : ''} aria-current={index === kycStepIndex ? 'step' : undefined}>
            <span className="kyc-step-dot" aria-hidden="true">{index < kycStepIndex ? '✓' : index + 1}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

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
              <input ref={nameRef} id="profile-name" name="name" value={name} onChange={(e) => { setName(e.target.value); profileForm.setFieldErrors({}); }} autoComplete="name" aria-invalid={Boolean(profileForm.fieldErrors.name)} />
              {profileForm.fieldErrors.name && <span className="customer-field-error">{profileForm.fieldErrors.name}</span>}
            </div>
            <div className="customer-form-field">
              <label htmlFor="profile-email">Email</label>
              <input id="profile-email" value={user?.email || ''} readOnly disabled />
              <small>Email không thể thay đổi trong V1.</small>
            </div>
            <button className="customer-save" type="submit" disabled={profileForm.busy}>{profileForm.busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
          </form>
        </section>
      )}

      {tab === 'documents' && <DocumentsTab />}
      {tab === 'password' && <PasswordTab />}
    </div>
  );
}
