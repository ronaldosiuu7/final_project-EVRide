import React from 'react';
import { ErrorState } from '../../lib/primitives.jsx';
import { Pagination } from './shared.jsx';

// Read-side shell state: ONE policy for every list surface
// (stale-while-revalidate):
// - skeleton only when there is no data yet (refetch keeps data on screen,
//   `isRefetching` lets the page mark aria-busy / dimming itself)
// - error with data -> stale banner + retry, data stays mounted
// - error without data -> ErrorState
// - empty only once settled with loaded-but-empty data
// - pagination renders iff the page passes a pagination object (pages
//   control visibility by passing null, e.g. History single-page)
// Presentation props (skeletonVariant/label/text) stay per-surface; the
// policy flags that used to parameterize divergence are gone.
export const DEFAULT_STALE_TEXT = 'Không tải được danh sách mới — đang hiển thị dữ liệu trước đó.';

export function resolveListShellState({
  loading = false,
  error = null,
  hasData = false,
  isEmpty = false,
  hasPagination = false,
} = {}) {
  const showStaleBanner = Boolean(error && hasData);
  return {
    isRefetching: Boolean(loading && hasData),
    showSkeleton: Boolean(loading && !hasData),
    showError: Boolean(error && !hasData),
    showStaleBanner,
    showEmpty: Boolean(!loading && hasData && isEmpty),
    showData: Boolean(hasData && !isEmpty),
    showPagination: Boolean(hasPagination),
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

function StaleBanner({ text, onRetry }) {
  return (
    <div className="wal-alert" role="alert">
      {text}{' '}
      <button type="button" className="wal-alert-retry" onClick={onRetry}>Thử lại</button>
    </div>
  );
}

// Detail-surface sibling of ListShell (single-record panels instead of
// paged lists): same resolver, no pagination. `skeleton` overrides the
// default skeleton-lines block for surfaces with bespoke placeholders.
export function AsyncView({
  loading = false,
  error = null,
  hasData = false,
  isEmpty = false,
  onRetry,
  skeleton = null,
  skeletonLabel,
  staleText = DEFAULT_STALE_TEXT,
  empty = null,
  children,
}) {
  const state = resolveListShellState({ loading, error, hasData, isEmpty });
  if (state.showSkeleton) {
    return skeleton ?? (
      <div role="status" aria-label={skeletonLabel}><SkeletonLines /></div>
    );
  }
  if (state.showError) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <>
      {state.showStaleBanner && <StaleBanner text={staleText} onRetry={onRetry} />}
      {state.showEmpty ? empty : state.showData || !hasData ? children : empty}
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
  staleText = DEFAULT_STALE_TEXT,
  empty = null,
  pagination = null,
  children,
}) {
  const state = resolveListShellState({
    loading, error, hasData, isEmpty, hasPagination: pagination != null,
  });

  return (
    <>
      {(state.showSkeleton || state.isRefetching) && skeletonText && (
        <p className="wal-hint">{skeletonText}</p>
      )}
      {state.showSkeleton && skeletonVariant === 'bare' && (
        <div role="status" aria-label={skeletonLabel}><SkeletonLines /></div>
      )}
      {state.showSkeleton && skeletonVariant !== 'bare' && (
        <div className="wal-skeleton" role="status" aria-label={skeletonLabel}><SkeletonLines /></div>
      )}
      {state.showError && <ErrorState error={error} onRetry={onRetry} />}
      {state.showStaleBanner && <StaleBanner text={staleText} onRetry={onRetry} />}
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
