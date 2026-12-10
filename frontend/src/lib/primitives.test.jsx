// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, ErrorState, Photo, Skeleton, ToneBadge } from './primitives.jsx';

describe('primitives (shared UI kit)', () => {
  afterEach(() => cleanup());

  it('ErrorState renders the error message and fires onRetry', () => {
    const onRetry = vi.fn();
    render(<ErrorState error={new Error('Mạng lỗi')} onRetry={onRetry} />);

    expect(screen.getByRole('alert').textContent).toContain('Mạng lỗi');
    fireEvent.click(screen.getByText('Thử lại'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('ErrorState falls back to the default text without an error and hides retry without onRetry', () => {
    render(<ErrorState error={null} />);

    expect(screen.getByRole('alert').textContent).toContain('Vui lòng kiểm tra kết nối và thử lại.');
    expect(screen.queryByText('Thử lại')).toBeNull();
  });

  it('EmptyState renders title and text', () => {
    render(<EmptyState title="Chưa có giao dịch" text="Danh sách trống." />);

    expect(screen.getByText('Chưa có giao dịch')).toBeTruthy();
    expect(screen.getByText('Danh sách trống.')).toBeTruthy();
  });

  it('ToneBadge applies the tone class and renders children', () => {
    const { container } = render(<ToneBadge tone="warning">PIN 20%</ToneBadge>);

    const badge = container.querySelector('.badge-warning');
    expect(badge).toBeTruthy();
    expect(badge.textContent).toBe('PIN 20%');
  });

  it('Skeleton renders the requested number of cards', () => {
    const { container } = render(<Skeleton count={2} />);

    expect(container.querySelectorAll('.skeleton-card')).toHaveLength(2);
  });

  it('Photo falls back to fallbackSrc when the primary image fails', () => {
    const { container } = render(<Photo src="primary.jpg" fallbackSrc="fallback.jpg" alt="" />);

    const img = container.querySelector('img');
    expect(img.getAttribute('src')).toBe('primary.jpg');
    fireEvent.error(img);
    expect(container.querySelector('img').getAttribute('src')).toBe('fallback.jpg');
  });
});
