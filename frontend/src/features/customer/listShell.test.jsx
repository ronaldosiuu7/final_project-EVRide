// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListShell, resolveListShellState } from './listShell.jsx';

afterEach(() => cleanup());

const err = { message: 'Boom' };
const pagination = {
  page: 2, totalPages: 3, total: 25, label: 'giao dịch', onPrev: vi.fn(), onNext: vi.fn(),
};

function shell(props = {}) {
  return render(
    <ListShell
      onRetry={vi.fn()}
      skeletonLabel="Đang tải giao dịch"
      empty={<p>Trống</p>}
      pagination={pagination}
      {...props}
    >
      <p>Dữ liệu</p>
    </ListShell>,
  );
}

describe('resolveListShellState', () => {
  it('loading without data shows skeleton and no data; loading with data is a refetch', () => {
    expect(resolveListShellState({ loading: true }).showSkeleton).toBe(true);
    const refetch = resolveListShellState({ loading: true, hasData: true, isEmpty: false });
    expect(refetch.showSkeleton).toBe(false);
    expect(refetch.isRefetching).toBe(true);
    expect(refetch.showData).toBe(true);
    // Support divergence: hint stays visible during a refetch.
    expect(resolveListShellState({ loading: true, hasData: true, loadingWithData: true }).showSkeleton).toBe(true);
  });

  it('error without data shows ErrorState; error with data shows stale banner only when enabled', () => {
    const noData = resolveListShellState({ error: err });
    expect(noData.showError).toBe(true);
    expect(noData.showStaleBanner).toBe(false);

    const stale = resolveListShellState({ error: err, hasData: true, staleBanner: true });
    expect(stale.showStaleBanner).toBe(true);
    expect(stale.showError).toBe(false);

    const plain = resolveListShellState({ error: err, hasData: true, errorWithData: true });
    expect(plain.showError).toBe(true);
    expect(plain.showStaleBanner).toBe(false);

    const neither = resolveListShellState({ error: err, hasData: true });
    expect(neither.showError).toBe(false);
    expect(neither.showStaleBanner).toBe(false);
  });

  it('empty gating diverges: with-data (Wallet/History) vs settled (Support)', () => {
    expect(resolveListShellState({ hasData: true, isEmpty: true }).showEmpty).toBe(true);
    expect(resolveListShellState({ hasData: false, isEmpty: true }).showEmpty).toBe(false);
    // with-data empty shows even alongside a stale error / refetch.
    expect(resolveListShellState({ hasData: true, isEmpty: true, error: err, staleBanner: true }).showEmpty).toBe(true);
    expect(resolveListShellState({ isEmpty: true, emptyMode: 'settled' }).showEmpty).toBe(true);
    expect(resolveListShellState({ isEmpty: true, emptyMode: 'settled', loading: true }).showEmpty).toBe(false);
    expect(resolveListShellState({ isEmpty: true, emptyMode: 'settled', error: err }).showEmpty).toBe(false);
  });

  it('data visibility: gated by hasData/!isEmpty unless alwaysRenderChildren (Support)', () => {
    expect(resolveListShellState({ hasData: true, isEmpty: false }).showData).toBe(true);
    expect(resolveListShellState({ hasData: true, isEmpty: true }).showData).toBe(false);
    expect(resolveListShellState({ hasData: false, isEmpty: false }).showData).toBe(false);
    expect(resolveListShellState({ alwaysRenderChildren: true }).showData).toBe(true);
    expect(resolveListShellState({ alwaysRenderChildren: true, error: err }).showData).toBe(true);
  });

  it('pagination visibility is page-controlled', () => {
    expect(resolveListShellState({ hasPagination: true }).showPagination).toBe(true);
    expect(resolveListShellState({ hasPagination: true, showPagination: false }).showPagination).toBe(false);
    expect(resolveListShellState({}).showPagination).toBe(false);
  });
});

describe('ListShell rendering', () => {
  it('wallet skeleton variant: wal-skeleton wrapper, label, three lines (last short)', () => {
    const { container } = shell({ loading: true, hasData: false });
    const skeleton = container.querySelector('.wal-skeleton');
    expect(skeleton).toBeTruthy();
    expect(skeleton.getAttribute('role')).toBe('status');
    expect(skeleton.getAttribute('aria-label')).toBe('Đang tải giao dịch');
    expect(container.querySelectorAll('.skeleton-line')).toHaveLength(3);
    expect(container.querySelectorAll('.skeleton-line.short')).toHaveLength(1);
    expect(screen.queryByText('Dữ liệu')).toBeNull();
  });

  it('bare skeleton variant has no wal-skeleton wrapper (History)', () => {
    const { container } = shell({ loading: true, skeletonVariant: 'bare', skeletonLabel: 'Đang tải lịch sử' });
    expect(container.querySelector('.wal-skeleton')).toBeNull();
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Đang tải lịch sử');
    expect(container.querySelectorAll('.skeleton-line')).toHaveLength(3);
  });

  it('hint skeleton variant renders the wal-hint text (Support)', () => {
    shell({ loading: true, skeletonVariant: 'hint', skeletonText: 'Đang tải ticket…', loadingWithData: true, hasData: true });
    expect(screen.getByText('Đang tải ticket…')).toBeTruthy();
  });

  it('error without data renders ErrorState and retry calls onRetry', () => {
    const onRetry = vi.fn();
    shell({ error: err, onRetry });
    expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
    expect(screen.getByText('Boom')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Dữ liệu')).toBeNull();
  });

  it('error with data + staleBanner renders stale banner (not ErrorState), keeps data, retry works', () => {
    const onRetry = vi.fn();
    const { container } = shell({ error: err, hasData: true, isEmpty: false, staleBanner: true, onRetry });
    expect(container.querySelector('.wal-alert')).toBeTruthy();
    expect(screen.getByText(/Không tải được danh sách mới/)).toBeTruthy();
    expect(screen.queryByText('Không tải được dữ liệu')).toBeNull();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
    fireEvent.click(container.querySelector('.wal-alert-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('empty state renders the page empty node instead of data; pagination still shown', () => {
    shell({ hasData: true, isEmpty: true });
    expect(screen.getByText('Trống')).toBeTruthy();
    expect(screen.queryByText('Dữ liệu')).toBeNull();
    expect(screen.getByText(/Trang 2 \/ 3 · 25 giao dịch/)).toBeTruthy();
  });

  it('data state renders children and shared Pagination with working prev/next', () => {
    const onPrev = vi.fn(); const onNext = vi.fn();
    shell({ hasData: true, isEmpty: false, pagination: { ...pagination, onPrev, onNext } });
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
    expect(screen.queryByText('Trống')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Trước' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('showPagination=false hides Pagination (History single-page case)', () => {
    shell({ hasData: true, isEmpty: false, showPagination: false });
    expect(screen.queryByText(/Trang 2 \/ 3/)).toBeNull();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
  });

  it('Support divergence: ErrorState + always-rendered list during error, settled empty hidden', () => {
    shell({
      error: err, hasData: true, isEmpty: true,
      errorWithData: true, alwaysRenderChildren: true, emptyMode: 'settled',
    });
    expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
    expect(screen.queryByText('Trống')).toBeNull();
  });

  it('Support settled empty shows only when settled and empty', () => {
    shell({ hasData: true, isEmpty: true, emptyMode: 'settled', alwaysRenderChildren: true });
    expect(screen.getByText('Trống')).toBeTruthy();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
  });
});
