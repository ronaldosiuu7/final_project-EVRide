import React, { useEffect, useRef, useState } from 'react';
import { api, captureIdentity, isSameIdentity } from '../../lib/api.js';
import { invalidateForEvent, useDocuments } from '../../lib/customerResources.js';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { uploadImage, validateImage } from './upload.js';
import { StatusBadge } from './shared.jsx';
import { AsyncView } from './listShell.jsx';
import { DOCUMENT_TYPES, labelForDocumentType } from '../../lib/statusVocabulary.js';

// Document-upload stages are an enum, not prose: progress and label both
// derive from the stage key (the previous string-matching progress parser
// is gone with its precedence quirks).
export const UPLOAD_STAGE_PROGRESS = { front: 35, back: 65, saving: 90 };
export const UPLOAD_STAGE_LABELS = {
  front: 'Đang tải ảnh mặt trước…',
  back: 'Đang tải ảnh mặt sau…',
  saving: 'Đang lưu giấy tờ…',
};

function fileIdFromUrl(url) {
  const match = /\/files\/(\d+)\/download/.exec(String(url || ''));
  return match ? match[1] : null;
}

// Documents tab: submitted-list, 2-step upload with identity-checked
// checkpointed uploads (retained across failures so retry never re-uploads
// or duplicates the document), and sensitive-file preview. Owns its own
// object-URL lifecycle.
export default function DocumentsTab() {
  const { showNotice } = useAuth();
  const docsQuery = useDocuments();
  const documents = docsQuery.data ?? [];
  const docsLoading = docsQuery.loading;
  const docsError = docsQuery.error;
  const objectUrlRef = useRef(null);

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

  useEffect(() => () => { if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current); }, []);

  const onPickFile = (key) => (event) => {
    const file = event.target.files?.[0] || null;
    const errorKey = key === 'front' ? 'front_file_id' : 'back_file_id';
    setUploadErrors((current) => ({ ...current, [errorKey]: undefined }));
    if (!file) {
      if (key === 'front') setFrontFile(null); else setBackFile(null);
      return;
    }
    const problem = validateImage(file);
    if (problem) {
      setUploadErrors((current) => ({ ...current, [errorKey]: problem }));
      return;
    }
    if (key === 'front') setFrontFile(file); else setBackFile(file);
  };

  const submitDocument = async (event) => {
    event.preventDefault();
    if (uploadBusy) return;
    const identity = captureIdentity();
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
        setUploadStage('front');
        front = await uploadImage(frontFile);
        if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
        setUploaded((current) => ({ ...current, front }));
      }
      if (!back) {
        setUploadStage('back');
        back = await uploadImage(backFile);
        if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
        setUploaded((current) => ({ ...current, back }));
      }
      if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
      setUploadStage('saving');
      await api.createDocument({
        document_type: docType,
        document_number: docNumber.trim(),
        front_file_id: front,
        back_file_id: back,
        ...(birthDate ? { birth_date: birthDate } : {}),
        ...(expiresOn ? { expires_on: expiresOn } : {}),
      });
      if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
      setUploaded({ front: null, back: null });
      setDocNumber(''); setBirthDate(''); setExpiresOn(''); setFrontFile(null); setBackFile(null);
      setUploadErrors({});
      showNotice('Đã nộp giấy tờ. Trạng thái sẽ chuyển sang Chờ duyệt.');
      invalidateForEvent('document-submitted');
    } catch (error) {
      if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
      const fields = error?.fieldErrors ?? {};
      if (Object.keys(fields).length) setUploadErrors(fields);
      else showNotice(error?.message || 'Không thể nộp giấy tờ. Ảnh đã tải sẽ được giữ để thử lại.', 'error');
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
    const identity = captureIdentity();
    setPreviewLoading(true);
    try {
      const { data } = await api.getDocumentSensitive(doc.id);
      if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
      const key = side === 'front' ? 'front_download_url' : 'back_download_url';
      const fileId = fileIdFromUrl(data?.[key]);
      if (!fileId) { showNotice('Giấy tờ này chưa có ảnh để xem.', 'info'); return; }
      const file = await api.downloadFile(fileId);
      if (!isSameIdentity(identity)) { showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error'); return; }
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = URL.createObjectURL(file.blob);
      setPreview({ url: objectUrlRef.current, filename: file.filename, contentType: file.contentType, side });
    } catch (error) {
      if (!isSameIdentity(identity)) showNotice('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.', 'error');
      else showNotice(error?.message || 'Không tải được ảnh giấy tờ.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const uploadProgress = UPLOAD_STAGE_PROGRESS[uploadStage] ?? 0;

  return (
    <>
        <section className="customer-tab-panel ev-enter" role="tabpanel">
          <div className="customer-card">
            <h2>Giấy tờ đã nộp</h2>
            <AsyncView
              loading={docsLoading}
              error={docsError}
              hasData={docsQuery.data != null}
              isEmpty={documents.length === 0}
              onRetry={() => docsQuery.reload()}
              skeleton={<div role="status" aria-label="Đang tải danh sách giấy tờ"><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
              empty={<p className="customer-muted">Bạn chưa nộp giấy tờ nào.</p>}
            >
            <div className="customer-doc-list ev-stagger">
              {documents.map((doc) => (
                  <article className="customer-doc-item" key={doc.id}>
                    <div className="customer-doc-main">
                      <strong>{labelForDocumentType(doc.document_type)}</strong>
                      <StatusBadge domain="document" status={doc.verified_status} />
                      <span className="customer-doc-number">{doc.document_number_masked}</span>
                    </div>
                    <div className="customer-doc-actions">
                      <button type="button" disabled={previewLoading} onClick={() => openDocumentFile(doc, 'front')}><Icon name="eye" size={15} /> Mặt trước</button>
                      <button type="button" disabled={previewLoading} onClick={() => openDocumentFile(doc, 'back')}><Icon name="eye" size={15} /> Mặt sau</button>
                    </div>
                    {doc.verified_status === 'REJECTED' && (
                      <p className="customer-doc-rejected" role="alert">
                        Giấy tờ này đã bị từ chối và hệ thống chưa ghi rõ lý do. Hãy xem lại ảnh mặt trước/mặt sau (rõ nét, đúng loại giấy tờ, ≤10 MB) rồi nộp lại ở mục "Nộp giấy tờ mới" bên dưới, hoặc liên hệ Hỗ trợ để được hướng dẫn cụ thể.
                      </p>
                    )}
                  </article>
              ))}
            </div>
            </AsyncView>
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
              {uploadStage && (
                <div className="kyc-progress-wrap">
                  <div
                    className="kyc-progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={uploadProgress}
                    aria-label={UPLOAD_STAGE_LABELS[uploadStage]}
                  >
                    <span style={{ transform: `scaleX(${uploadProgress / 100})` }} />
                  </div>
                  <p className="customer-muted" role="status">{UPLOAD_STAGE_LABELS[uploadStage]}</p>
                </div>
              )}
              <button className="customer-save" type="submit" disabled={uploadBusy}><Icon name="upload" size={16} /> {uploadBusy ? 'Đang nộp…' : 'Nộp giấy tờ'}</button>
            </form>
          </div>
        </section>

      {preview && (
        <Overlay open onClose={closePreview} label={`Xem trước ${preview.filename}`}>
          <div className="customer-preview">
            <div className="customer-preview-head">
              <strong>{preview.filename}</strong>
              <button type="button" onClick={closePreview} aria-label="Đóng"><Icon name="close" size={19} /></button>
            </div>
            {preview.contentType.startsWith('image/')
              ? <img src={preview.url} alt={`Ảnh ${preview.side === 'front' ? 'mặt trước' : 'mặt sau'} của giấy tờ`} />
              : <a href={preview.url} download={preview.filename}>Tải xuống {preview.filename}</a>}
            <a className="customer-secondary-link" href={preview.url} download={preview.filename}><Icon name="download" size={16} /> Tải xuống</a>
          </div>
        </Overlay>
      )}
    </>
  );
}
