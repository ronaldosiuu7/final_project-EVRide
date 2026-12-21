import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../../lib/icons.jsx';
import Button from './Button';

/**
 * Menu thao tác phụ ("⋯") định vị fixed để không bị cắt bởi bảng có overflow-x hoặc cột sticky.
 */
export default function RowActionMenu({ items = [], label = 'Thao tác khác' }) {
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });

  const visibleItems = items.filter(Boolean);

  useEffect(() => {
    if (!open || visibleItems.length === 0) return undefined;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 185;
      const estimatedHeight = visibleItems.length * 36 + 12;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estimatedHeight && rect.top > estimatedHeight
          ? Math.max(8, rect.top - estimatedHeight - 4)
          : Math.min(window.innerHeight - 12, rect.bottom + 4);
      const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
      setCoords({ top, left });
    }
    const onOutside = (event) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, visibleItems.length]);

  if (visibleItems.length === 0) return null;

  return (
    <div className="row-menu">
      <Button
        ref={triggerRef}
        type="button"
        size="sm"
        variant="ghost"
        className="row-menu-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        <Icon name="moreVertical" size={16} />
      </Button>
      {open && (
        <div
          ref={menuRef}
          className="row-menu-popover"
          role="menu"
          style={{ top: coords.top, left: coords.left }}
          onClick={(event) => event.stopPropagation()}
        >
          {visibleItems.map((item) => (
            <button
              key={item.key || item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={item.title}
              className={`row-menu-item ${item.tone === 'danger' ? 'is-danger' : ''} ${item.tone === 'primary' ? 'is-primary' : ''}`.trim()}
              onClick={() => {
                setOpen(false);
                item.onClick?.();
              }}
            >
              {item.icon && <Icon name={item.icon} size={15} />}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
