// ADAPTER BOUNDARY FOR #15:
// Cầu nối upload và download file riêng tư dùng API hiện có của backend (/files/upload, /files/{id}/download).
// Khi #15 hoàn thiện module upload/download dùng chung, chỉ cần trỏ lại hai hàm dưới đây.

import {
  ApiError,
  createTimeoutSignal,
  getAccessToken,
  resolveApiUrl,
} from './apiClient.js';

export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB theo backend/app/api/v1/files.py
const FILE_UPLOAD_TIMEOUT_MS = 60000;
const FILE_DOWNLOAD_TIMEOUT_MS = 30000;
const PRIVATE_FILE_PATH_PATTERN = /^\/(?:api\/v1\/)?files\/([1-9][0-9]*)\/download$/;
const POSITIVE_ID_PATTERN = /^[1-9][0-9]*$/;

/**
 * Kiểm tra chữ ký byte đầu tệp (magic bytes) để chặn sớm tệp giả mạo đuôi/MIME (HTML, SVG, script...).
 * Lưu ý: backend vẫn luôn là lớp kiểm tra bắt buộc ở phía máy chủ.
 */
export function hasValidImageMagicBytes(bytes, expectedMime = null) {
  if (!bytes || bytes.length < 3) return false;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  const isWebp =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50; // P

  if (expectedMime === 'image/jpeg') return isJpeg;
  if (expectedMime === 'image/png') return isPng;
  if (expectedMime === 'image/webp') return isWebp;
  return isJpeg || isPng || isWebp;
}

/**
 * Chỉ chấp nhận fileId số nguyên dương hoặc đúng path tải file nội bộ `/api/v1/files/{id}/download`
 * để tránh gửi Bearer token ra domain ngoài hoặc bị path traversal.
 */
export function normalizeDownloadPath(fileIdOrPath) {
  const raw = String(fileIdOrPath ?? '').trim();
  if (POSITIVE_ID_PATTERN.test(raw)) {
    return `/files/${raw}/download`;
  }
  const match = raw.match(PRIVATE_FILE_PATH_PATTERN);
  if (match) {
    return `/files/${match[1]}/download`;
  }
  throw new ApiError(400, 'INVALID_REQUEST', 'Đường dẫn tệp tải xuống không hợp lệ.');
}

export function validateEvidenceFile(file) {
  if (!file) {
    return 'Vui lòng chọn một tệp ảnh.';
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return 'Chỉ chấp nhận tệp ảnh định dạng JPEG, PNG hoặc WebP.';
  }
  if (file.size < 1 || file.size > MAX_EVIDENCE_FILE_BYTES) {
    return 'Kích thước tệp phải từ 1 byte đến tối đa 10 MiB.';
  }
  return '';
}

export async function validateEvidenceMagicBytes(file) {
  if (!file || typeof file.slice !== 'function') return '';
  try {
    const headerBuffer = await file.slice(0, 12).arrayBuffer();
    const headerBytes = new Uint8Array(headerBuffer);
    if (!hasValidImageMagicBytes(headerBytes, file.type)) {
      return 'Nội dung tệp không khớp định dạng ảnh JPEG, PNG hoặc WebP hợp lệ.';
    }
    return '';
  } catch {
    return 'Không thể đọc nội dung tệp ảnh để kiểm tra.';
  }
}

export async function uploadEvidenceFile(file, { signal, timeoutMs = FILE_UPLOAD_TIMEOUT_MS } = {}) {
  const validationError = validateEvidenceFile(file);
  if (validationError) {
    throw new ApiError(422, 'VALIDATION_ERROR', validationError);
  }
  const signatureError = await validateEvidenceMagicBytes(file);
  if (signatureError) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', signatureError);
  }

  const formData = new FormData();
  formData.append('file', file);

  const token = getAccessToken();
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const timeoutGuard = createTimeoutSignal(signal, timeoutMs);
  let response;
  try {
    response = await fetch(resolveApiUrl('/files/upload'), {
      method: 'POST',
      headers,
      body: formData,
      credentials: 'include',
      signal: timeoutGuard.signal,
    });
  } catch (networkErr) {
    if (timeoutGuard.didTimeout()) {
      throw new ApiError(504, 'REQUEST_TIMEOUT', 'Tải tệp lên quá thời gian chờ. Vui lòng thử lại.');
    }
    if (networkErr?.name === 'AbortError') {
      throw networkErr;
    }
    throw new ApiError(0, 'DEPENDENCY_UNAVAILABLE', 'Không thể tải tệp lên máy chủ.');
  } finally {
    timeoutGuard.cleanup();
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const errObj = payload?.error || {};
    throw new ApiError(
      response.status,
      errObj.code || 'HTTP_ERROR',
      errObj.message || 'Tải ảnh thất bại.'
    );
  }
  return payload?.data ?? payload;
}

export async function downloadPrivateFileBlob(
  fileIdOrPath,
  { signal, timeoutMs = FILE_DOWNLOAD_TIMEOUT_MS } = {}
) {
  const safePath = normalizeDownloadPath(fileIdOrPath);
  const url = resolveApiUrl(safePath);

  const token = getAccessToken();
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const timeoutGuard = createTimeoutSignal(signal, timeoutMs);
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: timeoutGuard.signal,
    });
  } catch (networkErr) {
    if (timeoutGuard.didTimeout()) {
      throw new ApiError(504, 'REQUEST_TIMEOUT', 'Tải ảnh quá thời gian chờ. Vui lòng thử lại.');
    }
    if (networkErr?.name === 'AbortError') {
      throw networkErr;
    }
    throw new ApiError(0, 'DEPENDENCY_UNAVAILABLE', 'Không thể tải tệp từ máy chủ.');
  } finally {
    timeoutGuard.cleanup();
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const errObj = payload?.error || {};
    throw new ApiError(
      response.status,
      errObj.code || 'HTTP_ERROR',
      errObj.message || `Không thể tải tệp (HTTP ${response.status}).`
    );
  }

  const contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Tệp trả về không thuộc định dạng ảnh được phép (JPEG, PNG, WebP).'
    );
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_EVIDENCE_FILE_BYTES) {
    throw new ApiError(413, 'FILE_TOO_LARGE', 'Kích thước tệp ảnh vượt quá giới hạn cho phép.');
  }
  if (!hasValidImageMagicBytes(bytes, contentType)) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Nội dung tệp ảnh không hợp lệ hoặc bị sai định dạng.'
    );
  }

  const safeBlob = new Blob([buffer], { type: contentType });
  const objectUrl = URL.createObjectURL(safeBlob);
  return {
    blob: safeBlob,
    objectUrl,
    contentType,
  };
}
