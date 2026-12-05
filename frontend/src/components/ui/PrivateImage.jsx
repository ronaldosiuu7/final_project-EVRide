import React, { useEffect, useState } from 'react';
import { downloadPrivateFileBlob } from '../../integrations/fileBridge';
import { getApiErrorMessage } from '../../utils/errorMessages';
import Button from './Button';

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function buildSafeDownloadName(label, contentType) {
  const base = String(label || 'evride-evidence')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'evride-evidence';
  const ext = EXT_BY_MIME[contentType] || 'jpg';
  return `${base}.${ext}`;
}

/**
 * Hiển thị ảnh riêng tư từ endpoint `/files/{id}/download` thông qua fetch kèm Bearer token
 * (chỉ chấp nhận JPEG/PNG/WebP đã kiểm tra MIME + magic bytes, không lộ token lên URL, tự giải phóng ObjectURL khi unmount).
 */
export default function PrivateImage({ fileIdOrUrl, alt = 'Ảnh đính kèm', label }) {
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
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setState({ loading: false, url: objectUrl, contentType, error: null });
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        setState({ loading: false, url: null, contentType: null, error: err });
      });

    return () => {
      cancelled = true;
      controller?.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [fileIdOrUrl]);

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
        <div className="field-error" role="alert">
          {getApiErrorMessage(state.error)}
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
