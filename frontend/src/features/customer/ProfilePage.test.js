// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { UPLOAD_STAGE_LABELS, UPLOAD_STAGE_PROGRESS } from './ProfilePage.jsx';

describe('upload stage enum', () => {
  it('maps each KYC stage key to its progress value', () => {
    expect(UPLOAD_STAGE_PROGRESS).toEqual({ front: 35, back: 65, saving: 90 });
  });

  it('labels every stage key', () => {
    expect(UPLOAD_STAGE_LABELS.front).toBe('Đang tải ảnh mặt trước…');
    expect(UPLOAD_STAGE_LABELS.back).toBe('Đang tải ảnh mặt sau…');
    expect(UPLOAD_STAGE_LABELS.saving).toBe('Đang lưu giấy tờ…');
    expect(Object.keys(UPLOAD_STAGE_LABELS).sort()).toEqual(Object.keys(UPLOAD_STAGE_PROGRESS).sort());
  });
});
