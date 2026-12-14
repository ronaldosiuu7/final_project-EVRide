import React, { useEffect, useState } from 'react';
import { downloadPrivateFileBlob, revokeObjectUrlSafely } from '../../integrations/fileBridge.js';
import { isAbortError } from '../../integrations/apiClient.js';
import { getApiErrorMessage } from '../../utils/errorMessages.js';
import Button from './Button';

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function buildSafeDownloadName(label, contentType) {
  const base =
    String(label || 'evride-evidence')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'evride-evidence';
  const ext = EXT_BY_MIME[contentType] || 'jpg';
  return `${base}.${ext}`;
}

/**
 * Hiển thị ảnh riêng tư từ endpoint `/files/{id}/download` thông qua API client kèm Bearer token:
 * - Chỉ chấp nhận JPEG/PNG/WebP đã kiểm tra MIME + magic bytes, không đưa token vào URL ảnh.
 * - Hủy request đang chạy qua AbortController và thu hồi Blob URL khi unmount hoặc đổi ảnh.
 * - Hỗ trợ nút thử tải lại khi gặp lỗi mạng/quyền tạm thời.
 */
export default function PrivateImage({ fileIdOrUrl, alt = 'Ảnh đính kèm', label }) {
  const [retryTick, setRetryTick] = useState(0);
  const [state, setState] = useState({ loading: false, url: null, contentType: null, error: null });

  useEffect(() => {
    if (!fileIdOrUrl) {
      setState({ loading: false, url: null, contentType: null, error: null });
      return undefined;
    }

    let cancelled = false;
    let createdUrl = null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setState({ loading: true, url: null, contentType: null, error: null });

    downloadPrivateFileBlob(fileIdOrUrl, { signal: controller?.signal })
      .then(({ objectUrl, contentType }) => {
        if (cancelled) {
          revokeObjectUrlSafely(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setState({ loading: false, url: objectUrl, contentType, error: null });
      })
      .catch((err) => {
        if (cancelled || isAbortError(err)) return;
        setState({ loading: false, url: null, contentType: null, error: err });
      });

    return () => {
      cancelled = true;
      controller?.abort();
      if (createdUrl) {
        revokeObjectUrlSafely(createdUrl);
      }
    };
  }, [fileIdOrUrl, retryTick]);

  if (!fileIdOrUrl) {
    return (
      <div className="private-image-box muted">
        {label ? `${label}: Không có ảnh` : 'Không có ảnh'}
      </div>
    );
  }

  const downloadFilename = buildSafeDownloadName(alt, state.contentType);

  return (
    <div className="private-image-box">
      {label && <div className="private-image-label">{label}</div>}
      {state.loading && <div className="muted">Đang tải ảnh bảo mật...</div>}
      {state.error && (
        <div className="stack-xs" role="alert">
          <div className="field-error">{getApiErrorMessage(state.error)}</div>
          <div>
            <Button size="sm" variant="secondary" onClick={() => setRetryTick((prev) => prev + 1)}>
              Thử tải lại ảnh
            </Button>
          </div>
        </div>
      )}
      {state.url && (
        <>
          <a href={state.url} target="_blank" rel="noopener noreferrer">
            <img src={state.url} alt={alt} className="private-image-preview" />
          </a>
          <div className="private-image-actions">
            <a href={state.url} download={downloadFilename} className="btn btn-sm btn-secondary">
              Tải ảnh về
            </a>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => window.open(state.url, '_blank', 'noopener,noreferrer')}
            >
              Mở tab mới
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
