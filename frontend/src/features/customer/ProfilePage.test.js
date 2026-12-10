// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { uploadStageProgress } from './ProfilePage.jsx';

describe('uploadStageProgress', () => {
  it('maps each KYC stage to its previous progress value', () => {
    expect(uploadStageProgress('Đang tải ảnh mặt trước…')).toBe(35);
    expect(uploadStageProgress('Đang tải ảnh mặt sau…')).toBe(65);
    expect(uploadStageProgress('Đang lưu giấy tờ…')).toBe(90);
  });

  it('defaults unmatched and empty stages to 35, with lưu taking precedence', () => {
    expect(uploadStageProgress('')).toBe(35);
    expect(uploadStageProgress(undefined)).toBe(35);
    expect(uploadStageProgress(null)).toBe(35);
    expect(uploadStageProgress('Đang tải ảnh mặt sau rồi lưu…')).toBe(90);
  });
});
