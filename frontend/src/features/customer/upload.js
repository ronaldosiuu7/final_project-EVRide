import { api } from '../../lib/api.js';

export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_FILE_SIZE = 10 * 1024 * 1024;

export function validateImage(file) {
  if (!file) return 'Vui lòng chọn tệp.';
  if (!ALLOWED_MIME.includes(file.type)) return 'Chỉ nhận JPEG, PNG hoặc WebP.';
  if (file.size < 1 || file.size > MAX_FILE_SIZE) return 'Tệp phải từ 1 byte đến 10 MB.';
  return null;
}

export async function uploadImage(file) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.uploadFile(form);
  // Boundary check: a missing file_id must fail loudly here, never become
  // the literal string "undefined" downstream attachment calls.
  if (data?.file_id === null || data?.file_id === undefined || data?.file_id === '') {
    throw new Error('Máy chủ không trả về mã tệp sau khi tải ảnh. Vui lòng thử lại.');
  }
  return String(data.file_id);
}
