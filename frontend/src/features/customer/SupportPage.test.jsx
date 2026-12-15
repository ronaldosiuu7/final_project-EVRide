// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport, jsonResponse } from '../../lib/test-utils.js';
import { TicketForm } from './SupportPage.jsx';

const RENTALS = [{ id: 'r1', vehicle_name: 'VinFast Evo' }];
let calls = [];
let handlerOverride = null;

function defaultHandler(url) {
  if (url.includes('/auth/login')) {
    return jsonResponse(200, { data: { access_token: 'tok', session_id: 's1', user: { id: '1', role: 'CUSTOMER' } } });
  }
  if (url.includes('/users/me')) return jsonResponse(200, { data: { id: '1', role: 'CUSTOMER' } });
  if (url.includes('/files/upload')) return jsonResponse(200, { data: { file_id: 'f1' } });
  if (url.includes('/attachments')) return jsonResponse(200, { data: {} });
  if (url.includes('/support-tickets')) return jsonResponse(200, { data: { id: 't1' } });
  return jsonResponse(200, { data: null });
}

let restoreTransport;

beforeAll(async () => {
  localStorage.clear();
  const transport = installTransport((url, init) => (handlerOverride ? handlerOverride(url, init) : defaultHandler(url, init)));
  restoreTransport = transport.restore;
  calls = transport.calls;
  // Authenticated intents refresh the session when no token is held; sign in
  // through the same transport seam (as lib/api.test.js does) and reset calls.
  await api.login({ email: 'a@b.c', password: 'secret' });
  calls.length = 0;
});

afterAll(() => restoreTransport());

afterEach(() => {
  cleanup();
  calls.length = 0;
});

function paths() {
  return calls.map((call) => call.url.replace('http://localhost:8000/api/v1', ''));
}

function submitForm(container) {
  fireEvent.submit(container.querySelector('form'));
}

function stubGeolocation(impl) {
  const previous = navigator.geolocation;
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: impl },
  });
  return () => {
    if (previous) Object.defineProperty(navigator, 'geolocation', { configurable: true, value: previous });
    else delete navigator.geolocation;
  };
}

describe('TicketForm', () => {
  it('ticket mode shows the title field and no category/GPS decoration', () => {
    const { container } = render(<TicketForm mode="ticket" rentals={RENTALS} />);

    expect(screen.getByText('Chủ đề')).not.toBeNull();
    expect(screen.getByText('Gửi ticket')).not.toBeNull();
    expect(screen.queryByText('Loại sự cố')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(container.querySelector('form').noValidate).toBe(true);
  });

  it('incident mode shows category and GPS, and no title field', () => {
    const { container } = render(<TicketForm mode="incident" rentals={RENTALS} />);

    expect(screen.getByText('Loại sự cố')).not.toBeNull();
    expect(screen.getByLabelText(/Gắn vị trí hiện tại/)).not.toBeNull();
    expect(screen.getByText('Gửi báo cáo')).not.toBeNull();
    expect(screen.queryByText('Chủ đề')).toBeNull();
    // Custom validation owns both modes now (no per-mode noValidate branch).
    expect(container.querySelector('form').noValidate).toBe(true);
  });

  it('incident mode rejects an empty description without calling the API', async () => {
    const { container } = render(<TicketForm mode="incident" rentals={RENTALS} />);

    submitForm(container);

    expect(await screen.findByText('Vui lòng mô tả sự cố để nhân viên tiếp nhận đúng.')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('surfaces evidence validation problems and does not keep the file', async () => {
    const { container } = render(<TicketForm mode="ticket" rentals={RENTALS} />);
    const bad = new File(['x'], 'photo.gif', { type: 'image/gif' });

    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [bad] } });

    expect(await screen.findByText('Chỉ nhận JPEG, PNG hoặc WebP.')).not.toBeNull();
  });

  it('ticket mode creates the ticket, then uploads and attaches evidence in order', async () => {
    const onCreated = vi.fn();
    const { container } = render(<TicketForm mode="ticket" rentals={RENTALS} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText('Chủ đề'), { target: { value: '  Cần hỗ trợ  ' } });
    fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: ' Xe có tiếng lạ ' } });
    const evidence = new File(['x'], 'evidence.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [evidence] } });
    submitForm(container);

    expect(await screen.findByText('Đã gửi ticket hỗ trợ.')).not.toBeNull();
    expect(paths()).toEqual([
      '/rentals/r1/support-tickets',
      '/files/upload',
      '/files/f1/attachments',
    ]);
    expect(JSON.parse(calls[0].init.body)).toEqual({ title: 'Cần hỗ trợ', description: 'Xe có tiếng lạ' });
    expect(calls[1].init.body.get('file').name).toBe('evidence.png');
    expect(JSON.parse(calls[2].init.body)).toEqual({ purpose: 'TICKET_EVIDENCE', support_ticket_id: 't1' });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Chủ đề').value).toBe('');
    expect(screen.getByLabelText('Mô tả').value).toBe('');
  });

  it('incident mode derives the title from the category and appends GPS coordinates', async () => {
    const restoreGeo = stubGeolocation((success) => success({ coords: { latitude: 10.75, longitude: 106.67 } }));
    try {
      const { container } = render(<TicketForm mode="incident" rentals={RENTALS} />);
      const [, categorySelect] = screen.getAllByRole('combobox');

      fireEvent.change(categorySelect, { target: { value: 'Hết pin' } });
      fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: ' Xe hết pin giữa đường ' } });
      fireEvent.click(screen.getByLabelText(/Gắn vị trí hiện tại/));
      submitForm(container);

      expect(await screen.findByText('Đã gửi báo cáo sự cố dưới dạng ticket. Nhân viên sẽ tiếp nhận.')).not.toBeNull();
      expect(paths()).toEqual(['/rentals/r1/support-tickets']);
      expect(JSON.parse(calls[0].init.body)).toEqual({
        title: '[Sự cố] Hết pin',
        description: 'Xe hết pin giữa đường\nVị trí: 10.75, 106.67',
      });
      expect(screen.getByLabelText('Mô tả').value).toBe('');
    } finally {
      restoreGeo();
    }
  });

  it('incident mode appends the denied-GPS text when permission is refused', async () => {
    const restoreGeo = stubGeolocation((_success, error) => error(new Error('denied')));
    try {
      const { container } = render(<TicketForm mode="incident" rentals={RENTALS} />);

      fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: 'Hỏng xe' } });
      fireEvent.click(screen.getByLabelText(/Gắn vị trí hiện tại/));
      submitForm(container);

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(JSON.parse(calls[0].init.body)).toEqual({
        title: '[Sự cố] Hỏng xe',
        description: 'Hỏng xe\nKhông lấy được vị trí.',
      });
    } finally {
      restoreGeo();
    }
  });

  it('aborts the evidence chain when identity changes after ticket creation', async () => {
    const onCreated = vi.fn();
    let resolveTicket;
    const ticketGate = new Promise((resolve) => {
      resolveTicket = () => resolve(jsonResponse(200, { data: { id: 't1' } }));
    });
    handlerOverride = (url) => {
      if (url.includes('/support-tickets')) return ticketGate;
      if (url.includes('/auth/login')) {
        return jsonResponse(200, { data: { access_token: 'tokB', session_id: 's2', user: { id: '2', role: 'CUSTOMER' } } });
      }
      if (url.includes('/users/me')) return jsonResponse(200, { data: { id: '2', role: 'CUSTOMER' } });
      return jsonResponse(200, { data: null });
    };
    try {
      const { container } = render(<TicketForm mode="ticket" rentals={RENTALS} onCreated={onCreated} />);

      fireEvent.change(screen.getByLabelText('Chủ đề'), { target: { value: 'Hỏi' } });
      fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: 'Mô tả' } });
      const evidence = new File(['x'], 'evidence.png', { type: 'image/png' });
      fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [evidence] } });
      submitForm(container);
      await waitFor(() => expect(calls.some((call) => call.url.includes('/support-tickets'))).toBe(true));

      // A different account signs in while ticket creation is still pending.
      await api.login({ email: 'b@b.c', password: 'secret' });
      resolveTicket();

      expect(await screen.findByText('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.')).not.toBeNull();
      expect(calls.some((call) => call.url.includes('/files/upload'))).toBe(false);
      expect(calls.some((call) => call.url.includes('/attachments'))).toBe(false);
      expect(onCreated).not.toHaveBeenCalled();
    } finally {
      handlerOverride = null;
    }
  });

  it('incident mode fires onCreated exactly once after a successful report', async () => {
    const onCreated = vi.fn();
    const { container } = render(<TicketForm mode="incident" rentals={RENTALS} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: ' Xe hết pin ' } });
    submitForm(container);

    expect(await screen.findByText('Đã gửi báo cáo sự cố dưới dạng ticket. Nhân viên sẽ tiếp nhận.')).not.toBeNull();
    expect(paths()).toEqual(['/rentals/r1/support-tickets']);
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Mô tả').value).toBe('');
  });

  it('incident mode does not fire onCreated when ticket creation fails', async () => {
    const onCreated = vi.fn();
    handlerOverride = (url) => {
      if (url.includes('/support-tickets')) {
        return jsonResponse(500, { error: { code: 'SERVER', message: 'Máy chủ lỗi' } });
      }
      return jsonResponse(200, { data: null });
    };
    try {
      const { container } = render(<TicketForm mode="incident" rentals={RENTALS} onCreated={onCreated} />);

      fireEvent.change(screen.getByLabelText('Mô tả'), { target: { value: ' Xe hết pin ' } });
      submitForm(container);

      expect(await screen.findByText('Máy chủ lỗi')).not.toBeNull();
      expect(paths()).toEqual(['/rentals/r1/support-tickets']);
      expect(onCreated).not.toHaveBeenCalled();
    } finally {
      handlerOverride = null;
    }
  });
});
