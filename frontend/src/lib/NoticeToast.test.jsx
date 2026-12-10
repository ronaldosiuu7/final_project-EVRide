// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setTransportForTests } from './api.js';
import { AuthProvider, useAuth } from './auth.jsx';
import NoticeToast from './NoticeToast.jsx';

function Probe() {
  const { showNotice } = useAuth();
  return (
    <>
      <button type="button" onClick={() => showNotice('Xin chào')}>show-hello</button>
      <button type="button" onClick={() => showNotice('Thay thế')}>show-replace</button>
    </>
  );
}

describe('NoticeToast (single global notice surface)', () => {
  let restoreTransport;

  beforeAll(() => {
    localStorage.clear();
    restoreTransport = setTransportForTests(async () => new Response(
      JSON.stringify({ data: null }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
  });

  afterAll(() => restoreTransport());

  afterEach(() => cleanup());

  it('renders nothing without a notice, then renders text and closes on demand', () => {
    render(<AuthProvider><Probe /><NoticeToast /></AuthProvider>);

    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByText('show-hello'));
    expect(screen.getByRole('status').textContent).toContain('Xin chào');

    fireEvent.click(screen.getByLabelText('Đóng thông báo'));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('replaces the visible text when showNotice is called again', () => {
    render(<AuthProvider><Probe /><NoticeToast /></AuthProvider>);

    fireEvent.click(screen.getByText('show-hello'));
    expect(screen.getByRole('status').textContent).toContain('Xin chào');

    fireEvent.click(screen.getByText('show-replace'));
    expect(screen.getByRole('status').textContent).toContain('Thay thế');
    expect(screen.getByRole('status').textContent).not.toContain('Xin chào');
  });
});
