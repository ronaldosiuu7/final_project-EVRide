import React from 'react';
import { ErrorState } from '../../lib/primitives.jsx';
import { Pagination } from './shared.jsx';

// Read-side list-page shell: filter/search (page-owned, passed as siblings)
// -> skeleton -> error/stale -> empty -> rows (page-owned) -> Pagination.
// Consumes the existing query result fields as-is (loading/error/data!=null
// as hasData, reload as onRetry). Loaders/fetchers and mutations stay in the
// pages (ADR-0001: no mutation module); row contents stay page-rendered in
// children. The three lists diverged deliberately, so each divergence is an
// explicit prop at the call site rather than silently unified here:
// - skeletonVariant 'wallet' | 'bare' | 'hint' (+ label/text)
// - staleBanner (Wallet/History) vs errorWithData (Support's plain ErrorState)
// - emptyMode 'with-data' (Wallet/History) vs 'settled' (Support)
// - alwaysRenderChildren (Support renders its list div in every state)
// - showPagination (History hides Pagination on a single page)
export const DEFAULT_STALE_TEXT = 'Không tải được danh sách mới — đang hiển thị dữ liệu trước đó.';

export function resolveListShellState({
  loading = false,
  error = null,
  hasData = false,
  isEmpty = false,
  staleBanner = false,
  errorWithData = false,
  loadingWithData = false,
  emptyMode = 'with-data',
  alwaysRenderChildren = false,
  showPagination = true,
  hasPagination = false,
} = {}) {
  const showStaleBanner = Boolean(error && hasData && staleBanner);
  return {
    isRefetching: Boolean(loading && hasData),
    showSkeleton: Boolean(loading && (!hasData || loadingWithData)),
    showError: Boolean(error && !showStaleBanner && (!hasData || errorWithData)),
    showStaleBanner,
    showEmpty: emptyMode === 'settled'
      ? Boolean(!loading && !error && isEmpty)
      : Boolean(hasData && isEmpty),
    showData: alwaysRenderChildren ? true : Boolean(hasData && !isEmpty),
    showPagination: Boolean(hasPagination && showPagination),
  };
}

function SkeletonLines() {
  return (
    <>
      <span className="skeleton-line" />
      <span className="skeleton-line" />
      <span className="skeleton-line short" />
    </>
  );
}

export function ListShell({
  loading = false,
  error = null,
  hasData = false,
  isEmpty = false,
  onRetry,
  skeletonVariant = 'wallet',
  skeletonLabel,
  skeletonText,
  staleBanner = false,
  staleText = DEFAULT_STALE_TEXT,
  errorWithData = false,
  loadingWithData = false,
  emptyMode = 'with-data',
  alwaysRenderChildren = false,
  empty = null,
  pagination = null,
  showPagination = true,
  children,
}) {
  const state = resolveListShellState({
    loading, error, hasData, isEmpty,
    staleBanner, errorWithData, loadingWithData, emptyMode, alwaysRenderChildren,
    showPagination, hasPagination: pagination != null,
  });

  return (
    <>
      {state.showSkeleton && skeletonVariant === 'hint' && (
        <p className="wal-hint">{skeletonText}</p>
      )}
      {state.showSkeleton && skeletonVariant === 'bare' && (
        <div role="status" aria-label={skeletonLabel}><SkeletonLines /></div>
      )}
      {state.showSkeleton && skeletonVariant === 'wallet' && (
        <div className="wal-skeleton" role="status" aria-label={skeletonLabel}><SkeletonLines /></div>
      )}
      {state.showError && <ErrorState error={error} onRetry={onRetry} />}
      {state.showStaleBanner && (
        <div className="wal-alert" role="alert">
          {staleText}{' '}
          <button type="button" className="wal-alert-retry" onClick={onRetry}>Thử lại</button>
        </div>
      )}
      {state.showEmpty && empty}
      {state.showData && children}
      {state.showPagination && (
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          label={pagination.label}
          onPrev={pagination.onPrev}
          onNext={pagination.onNext}
        />
      )}
    </>
  );
}
