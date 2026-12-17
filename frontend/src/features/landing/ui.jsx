import React from 'react';
import { AsyncSection, EmptyState, Skeleton } from '../../lib/primitives.jsx';

// Dual-layer rolling label for primary CTAs. Visual only (aria-hidden):
// the parent control must carry the real name via aria-label.
export function RollingText({ text }) {
  return (
    <span className="cta-roll" aria-hidden="true">
      <span className="cta-roll-track">
        <span className="cta-layer">{text}</span>
        <span className="cta-layer">{text}</span>
      </span>
    </span>
  );
}

export function SectionHeading({ id, title, description, action }) {
  return (
    <div className="section-heading" id={id}>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {action && <div className="section-action">{action}</div>}
    </div>
  );
}

// Presentation-only shell for the landing catalog sections: heading plus
// the shared async state around a caller-built grid. Fetches nothing and
// owns no copy — each section passes its own heading, empty state and cards.
export function CatalogSection({ className, label, id, title, description, action, query, onRetry, emptyTitle, emptyText, children }) {
  return (
    <section className={className} aria-label={label}>
      <div className="container">
        <SectionHeading id={id} title={title} description={description} action={action} />
        <AsyncSection query={query} onRetry={onRetry} skeleton={<Skeleton count={3} />} empty={<EmptyState title={emptyTitle} text={emptyText} />}>
          {children}
        </AsyncSection>
      </div>
    </section>
  );
}
