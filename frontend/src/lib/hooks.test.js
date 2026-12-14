// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useModKeyFocus } from './hooks.js';

function setupTarget() {
  const target = { getClientRects: () => [{}], focus: vi.fn(), select: vi.fn() };
  const ref = { current: target };
  const { unmount } = renderHook(() => useModKeyFocus(ref));
  const press = (init) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => { document.dispatchEvent(event); });
    return event;
  };
  return { target, press, unmount };
}

describe('useModKeyFocus', () => {
  it('does not steal focus or preventDefault on a plain k keystroke', () => {
    const { target, press, unmount } = setupTarget();
    const event = press({ key: 'k' });
    expect(target.focus).not.toHaveBeenCalled();
    expect(target.select).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    unmount();
  });

  it('focuses and selects the target on Ctrl+K', () => {
    const { target, press, unmount } = setupTarget();
    const event = press({ key: 'k', ctrlKey: true });
    expect(target.focus).toHaveBeenCalledTimes(1);
    expect(target.select).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    unmount();
  });

  it('focuses the target on Cmd+K', () => {
    const { target, press, unmount } = setupTarget();
    const event = press({ key: 'k', metaKey: true });
    expect(target.focus).toHaveBeenCalledTimes(1);
    expect(target.select).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    unmount();
  });

  it('does not focus on Ctrl with a different key', () => {
    const { target, press, unmount } = setupTarget();
    const event = press({ key: 'x', ctrlKey: true });
    expect(target.focus).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    unmount();
  });

  it('matches k case-insensitively when a modifier is held (Ctrl+Shift+K)', () => {
    const { target, press, unmount } = setupTarget();
    press({ key: 'K', ctrlKey: true, shiftKey: true });
    expect(target.focus).toHaveBeenCalledTimes(1);
    unmount();
  });
});
