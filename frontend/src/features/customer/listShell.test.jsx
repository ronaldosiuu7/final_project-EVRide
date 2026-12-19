// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AsyncView, ListShell, resolveListShellState } from './listShell.jsx';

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

describe('resolveListShellState (one stale-while-revalidate policy)', () => {
  it('loading without data shows skeleton; loading with data is a refetch keeping data', () => {
    expect(resolveListShellState({ loading: true }).showSkeleton).toBe(true);
    const refetch = resolveListShellState({ loading: true, hasData: true, isEmpty: false });
    expect(refetch.showSkeleton).toBe(false);
    expect(refetch.isRefetching).toBe(true);
    expect(refetch.showData).toBe(true);
  });

  it('error without data shows ErrorState; error with data always shows the stale banner', () => {
    const noData = resolveListShellState({ error: err });
    expect(noData.showError).toBe(true);
    expect(noData.showStaleBanner).toBe(false);

    const stale = resolveListShellState({ error: err, hasData: true });
    expect(stale.showStaleBanner).toBe(true);
    expect(stale.showError).toBe(false);
    expect(stale.showData).toBe(true);
  });

  it('empty shows only once settled with loaded-but-empty data', () => {
    expect(resolveListShellState({ hasData: true, isEmpty: true }).showEmpty).toBe(true);
    expect(resolveListShellState({ hasData: false, isEmpty: true }).showEmpty).toBe(false);
    expect(resolveListShellState({ hasData: true, isEmpty: true, loading: true }).showEmpty).toBe(false);
  });

  it('pagination visibility follows the passed object only', () => {
    expect(resolveListShellState({ hasPagination: true }).showPagination).toBe(true);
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

  it('skeletonText shows during initial load and refetch (Support hint)', () => {
    shell({ loading: true, hasData: true, isEmpty: false, skeletonText: 'Đang tải ticket…' });
    expect(screen.getByText('Đang tải ticket…')).toBeTruthy();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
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

  it('error with data renders stale banner (not ErrorState), keeps data, retry works', () => {
    const onRetry = vi.fn();
    const { container } = shell({ error: err, hasData: true, isEmpty: false, onRetry });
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

  it('pagination=null hides Pagination (History single-page case)', () => {
    shell({ hasData: true, isEmpty: false, pagination: null });
    expect(screen.queryByText(/Trang 2 \/ 3/)).toBeNull();
    expect(screen.getByText('Dữ liệu')).toBeTruthy();
  });
});

describe('AsyncView (detail surfaces)', () => {
  function view(props = {}) {
    return render(
      <AsyncView onRetry={vi.fn()} skeletonLabel="Đang tải" empty={<p>Trống</p>} {...props}>
        <p>Chi tiết</p>
      </AsyncView>,
    );
  }

  it('shows the custom skeleton while loading without data', () => {
    view({ loading: true, skeleton: <p>Khung xương</p> });
    expect(screen.getByText('Khung xương')).toBeTruthy();
    expect(screen.queryByText('Chi tiết')).toBeNull();
  });

  it('shows ErrorState on error without data', () => {
    view({ error: err });
    expect(screen.getByText('Không tải được dữ liệu')).toBeTruthy();
    expect(screen.queryByText('Chi tiết')).toBeNull();
  });

  it('keeps children with a stale banner on error with data', () => {
    view({ error: err, hasData: true });
    expect(screen.getByText(/Không tải được danh sách mới/)).toBeTruthy();
    expect(screen.getByText('Chi tiết')).toBeTruthy();
  });

  it('shows empty once settled with loaded-but-empty data', () => {
    view({ hasData: true, isEmpty: true });
    expect(screen.getByText('Trống')).toBeTruthy();
    expect(screen.queryByText('Chi tiết')).toBeNull();
  });
});
