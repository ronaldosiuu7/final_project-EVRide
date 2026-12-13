// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StatusBadge } from './shared.jsx';

// StatusBadge delegation: label+tone come from lib/statusVocabulary.js per
// domain (see lib/statusVocabulary.test.jsx for the vocabulary itself).
describe('StatusBadge delegates to the vocabulary per domain', () => {
  afterEach(() => cleanup());

  it('defaults to rental for existing callers', () => {
    const { container } = render(<StatusBadge status="IN_RENT" />);
    const badge = container.querySelector('.customer-status-badge');
    expect(badge.className).toContain('tone-info');
    expect(screen.getByText('Đang thuê')).toBeTruthy();
  });

  it.each([
    ['walletTransaction', 'SUCCESS', 'tone-success', 'Thành công'],
    ['walletTransaction', 'PENDING', 'tone-warning', 'Đang xử lý'],
    ['ticket', 'OPEN', 'tone-warning', 'Mở'],
    ['ticket', 'IN_PROGRESS', 'tone-info', 'Đang xử lý'],
    ['document', 'VERIFIED', 'tone-success', 'Đã xác minh'],
    ['document', 'REJECTED', 'tone-danger', 'Bị từ chối'],
    ['ticket', 'WHATEVER', 'tone-neutral', 'WHATEVER'],
  ])('%s %s -> %s %s', (domain, status, toneClass, label) => {
    const { container } = render(<StatusBadge domain={domain} status={status} />);
    const badge = container.querySelector('.customer-status-badge');
    expect(badge.className).toContain(toneClass);
    expect(screen.getByText(label)).toBeTruthy();
    cleanup();
  });
});
