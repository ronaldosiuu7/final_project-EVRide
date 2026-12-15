import React from 'react';
import { Icon } from '../../lib/icons.jsx';
import { Skeleton } from '../../lib/primitives.jsx';

// Session-restore shell skeleton for the customer guard. Lives in its own
// module (not CustomerLayout) so App.jsx can use it as the guard fallback
// without statically importing the lazy customer layout chunk.
export function CustomerShellSkeleton() {
  return (
    <div className="customer-app">
      <aside className="customer-sidebar" aria-hidden="true">
        <span className="customer-brand">
          <span className="customer-brand-mark"><Icon name="bolt" size={21} /></span>
          <span className="customer-brand-text">EVRide</span>
        </span>
        <div className="customer-skel-nav">
          {Array.from({ length: 7 }, (_, index) => (
            <span key={index} className={`customer-skel-bar${index === 0 ? ' is-active' : ''}`} />
          ))}
        </div>
      </aside>
      <div className="customer-body">
        <header className="customer-topbar" aria-hidden="true">
          <span className="customer-skel-pill" />
        </header>
        <main className="customer-content">
          <div className="route-loading" role="status" aria-live="polite">
            <span className="route-spinner"><Icon name="refresh" size={24} /></span>
            <p>Đang khôi phục phiên của bạn…</p>
          </div>
          <div aria-hidden="true"><Skeleton count={3} /></div>
        </main>
      </div>
      <div className="customer-skel-bottomnav" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => <span key={index} className="customer-skel-bar" />)}
      </div>
    </div>
  );
}
