import React from 'react';
import { api } from './api.js';
import { useAsync } from './useAsync.js';

// FAQ source id from a source URL: last path segment, query/hash and any
// trailing slashes stripped, percent-decoded. Empty when there is no segment.
export function faqSourceIdFromUrl(url) {
  if (!url) return '';
  const clean = String(url).split('?')[0].split('#')[0].replace(/\/+$/, '');
  return decodeURIComponent(clean.split('/').pop() || '');
}

// One FAQ-source fetch (useAsync) for the landing FAQ panel and the support
// chat overlay; each caller keeps its own trigger and wrapper. Default
// rendering is the landing inline panel; renderContent lets a caller render
// the settled state in its own shell (return null while loading to keep the
// support overlay's appear-after-fetch behaviour).
// (Moved out of primitives.jsx: this is a data-fetching feature panel, not
// a presentational primitive.)
export function FaqSourcePanel({ source, enabled = true, renderContent }) {
  const sourceId = faqSourceIdFromUrl(source?.url);
  const sourceQuery = useAsync(
    ({ signal }) => api.faqSource(sourceId, { signal }),
    [sourceId],
    { enabled: enabled && Boolean(sourceId) },
  );
  if (!sourceId) return null;
  if (renderContent) {
    return renderContent({
      loading: sourceQuery.loading, error: sourceQuery.error, data: sourceQuery.data, sourceId, enabled,
    });
  }
  if (!enabled) return null;
  if (sourceQuery.loading) return <p className="source-panel">Đang tải nguồn…</p>;
  if (sourceQuery.error) return <p className="source-panel">{sourceQuery.error?.message || 'Không tải được nguồn.'}</p>;
  if (sourceQuery.data != null) return <div className="source-panel">{String(sourceQuery.data || 'Nguồn không có nội dung.')}</div>;
  return null;
}
