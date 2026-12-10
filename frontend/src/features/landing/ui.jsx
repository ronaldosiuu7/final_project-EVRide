import React from 'react';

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
