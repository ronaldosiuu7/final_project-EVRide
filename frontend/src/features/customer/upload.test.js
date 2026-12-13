// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOWED_MIME, MAX_FILE_SIZE, uploadImage, validateImage } from './upload.js';
import { api } from '../../lib/api.js';

vi.mock('../../lib/api.js', () => ({
  api: { uploadFile: vi.fn() },
}));

describe('validateImage', () => {
  it('requires a file', () => {
    expect(validateImage(null)).toBe('Vui lòng chọn tệp.');
    expect(validateImage(undefined)).toBe('Vui lòng chọn tệp.');
  });

  it('accepts each allowed MIME at the size boundaries', () => {
    for (const type of ALLOWED_MIME) {
      expect(validateImage({ type, size: 1 })).toBeNull();
      expect(validateImage({ type, size: MAX_FILE_SIZE })).toBeNull();
    }
    expect(ALLOWED_MIME).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(MAX_FILE_SIZE).toBe(10 * 1024 * 1024);
  });

  it('rejects other MIME types with the shared message', () => {
    for (const type of ['image/gif', 'application/pdf', '']) {
      expect(validateImage({ type, size: 100 })).toBe('Chỉ nhận JPEG, PNG hoặc WebP.');
    }
  });

  it('rejects empty and oversized files with the shared message', () => {
    expect(validateImage({ type: 'image/png', size: 0 })).toBe('Tệp phải từ 1 byte đến 10 MB.');
    expect(validateImage({ type: 'image/png', size: MAX_FILE_SIZE + 1 })).toBe('Tệp phải từ 1 byte đến 10 MB.');
  });

  it('checks MIME before size', () => {
    expect(validateImage({ type: 'image/gif', size: 0 })).toBe('Chỉ nhận JPEG, PNG hoặc WebP.');
  });
});

describe('uploadImage', () => {
  const file = { name: 'front.jpg', type: 'image/jpeg', size: 100 };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the server file id as a string', async () => {
    api.uploadFile.mockResolvedValue({ data: { file_id: 42 } });
    await expect(uploadImage(file)).resolves.toBe('42');
  });

  it('throws instead of returning "undefined" when the server omits file_id', async () => {
    api.uploadFile.mockResolvedValue({ data: {} });
    await expect(uploadImage(file)).rejects.toThrow('không trả về mã tệp');
  });
});
