// Dịch vụ upload và tải tệp riêng tư dùng chung cho toàn dự án (#15 & #16).
// - Đi qua `apiRequest` để thừa hưởng Bearer token trong header (KHÔNG đưa token vào URL),
//   timeout, AbortSignal, chuẩn hóa lỗi và tự động làm mới token khi gặp 401 TOKEN_EXPIRED.
// - Không tự đặt header Content-Type cho FormData để trình duyệt tự sinh multipart boundary chuẩn.

import { API_BASE_URL, ApiError, DEFAULT_BASE_URL, apiRequest } from './apiClient.js';

// apiRequest delegates fetch to lib/transport and sources token/session from
// lib/session, so uploads/downloads inherit Bearer + refresh-once rules.
import { isPositiveIdString } from '../utils/validation.js';

export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
export const MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB theo backend/app/api/v1/files.py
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
 * Chỉ chấp nhận fileId số nguyên dương, đường dẫn nội bộ `/(api/v1/)?files/{id}/download`
 * hoặc URL cùng nguồn với API_BASE_URL khớp mẫu `/files/{id}/download`.
 */
export function normalizeDownloadPath(fileIdOrPath) {
  const raw = String(fileIdOrPath ?? '').trim();
  if (POSITIVE_ID_PATTERN.test(raw)) {
    return `/files/${raw}/download`;
  }
  const directMatch = raw.match(PRIVATE_FILE_PATH_PATTERN);
  if (directMatch) {
    return `/files/${directMatch[1]}/download`;
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const expectedOrigin = new URL(
        API_BASE_URL || DEFAULT_BASE_URL,
        globalThis.location?.origin || DEFAULT_BASE_URL
      ).origin;
      const parsed = new URL(raw);
      if (
        parsed.origin === expectedOrigin &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash
      ) {
        const originMatch = parsed.pathname.match(PRIVATE_FILE_PATH_PATTERN);
        if (originMatch) {
          return `/files/${originMatch[1]}/download`;
        }
      }
    } catch {
      // Rơi xuống throw ApiError bên dưới.
    }
  }
  throw new ApiError(400, 'INVALID_REQUEST', 'Đường dẫn tệp tải xuống không hợp lệ.');
}

export function formatFileSize(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes)) || Number(bytes) < 0) {
    return 'Chưa rõ kích thước';
  }
  const size = Number(bytes);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

export function revokeObjectUrlSafely(url) {
  if (!url || typeof url !== 'string') return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Bỏ qua nếu môi trường không hỗ trợ hoặc URL đã được thu hồi.
  }
}

export function validateEvidenceFile(file) {
  if (!file) {
    return 'Vui lòng chọn một tệp ảnh.';
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return 'Chỉ chấp nhận tệp ảnh định dạng JPEG, PNG hoặc WebP.';
  }
  if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size < 1 || file.size > MAX_EVIDENCE_FILE_BYTES) {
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

export async function uploadEvidenceFile(file, { signal, timeoutMs = 30000 } = {}) {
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

  const { data } = await apiRequest('/files/upload', {
    method: 'POST',
    body: formData,
    signal,
    timeoutMs,
  });

  if (!data || !isPositiveIdString(data.file_id) || data.status !== 'READY') {
    throw new ApiError(
      502,
      'UPLOAD_INCOMPLETE',
      'Tệp chưa sẵn sàng trên hệ thống sau khi tải lên. Vui lòng thử lại.'
    );
  }

  return data;
}

export async function downloadPrivateFileBlob(fileIdOrPath, { signal, timeoutMs = 30000 } = {}) {
  const safePath = normalizeDownloadPath(fileIdOrPath);

  const response = await apiRequest(safePath, {
    method: 'GET',
    responseType: 'blob',
    signal,
    timeoutMs,
  });

  const blob = response.data;
  const contentType = String(response.contentType || blob?.type || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Tệp trả về không thuộc định dạng ảnh được phép (JPEG, PNG, WebP).'
    );
  }

  if (!blob || typeof blob.arrayBuffer !== 'function') {
    throw new ApiError(502, 'DEPENDENCY_UNAVAILABLE', 'Dữ liệu tệp ảnh trả về không hợp lệ.');
  }

  const buffer = await blob.arrayBuffer();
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
    filename: response.filename || null,
    revoke: () => revokeObjectUrlSafely(objectUrl),
  };
}
