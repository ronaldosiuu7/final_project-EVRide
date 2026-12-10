// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ALLOWED_MIME, MAX_FILE_SIZE, validateImage } from './upload.js';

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
