// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { applyGrant, clearSession } from '../../lib/session.js';
import { createDeferred, makeGrant, makeUser, resetWebStorage } from '../../lib/test-utils.js';
import { useRentalReturn } from './ReturnFlow.jsx';

vi.mock('../map/StationMap.jsx', () => ({
  default: ({ stations, onSelectStation }) => <button onClick={() => onSelectStation(stations[1])}>Pin B</button>,
}));

const stations = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const nearestStations = stations.map((station) => ({ station }));
const quote = { rental_id: '1', return_station_id: 'a', total_amount: '10000.00' };

function Trip({ id = '1', status = 'IN_RENT', onQuote }) {
  const { controls, picker } = useRentalReturn({ rental: { id, status }, stations, nearestStations, onQuote });
  return <>{controls}{picker}</>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession(false);
  resetWebStorage();
});

function startQuote() {
  const response = createDeferred();
  const request = vi.spyOn(api, 'requestReturnQuote').mockReturnValueOnce(response.promise);
  const onQuote = vi.fn();
  const view = render(<Trip onQuote={onQuote} />);
  view.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
  fireEvent.click(view.getByText('Trả xe tại trạm'));
  fireEvent.click(view.getByText('Xác nhận trạm trả & xem báo giá'));
  view.container.querySelectorAll('[data-station]').forEach((node) => { node.scrollIntoView = vi.fn(); });
  fireEvent.click(view.getByText('Xem báo giá trả xe'));
  expect(request).toHaveBeenCalledWith('1', { return_station_id: 'a' });
  return { view, request, response, onQuote };
}

it.each(['B', 'Pin B'])('keeps selection and quote aligned after picking %s', async (target) => {
  const { view, request, response, onQuote } = startQuote();
  expect(view.getByText('Đang báo giá…').disabled).toBe(true);
  fireEvent.click(view.getByRole('button', { name: new RegExp('^' + target) }));
  expect(view.getByText('Xem báo giá trả xe').disabled).toBe(false);
  await act(async () => response.resolve({ data: quote }));
  expect(onQuote).toHaveBeenCalledOnce();
  expect(view.queryByRole('status')).toBeNull();
  request.mockResolvedValueOnce({ data: { ...quote, return_station_id: 'b' } });
  fireEvent.click(view.getByText('Xem báo giá trả xe'));
  expect(await view.findByRole('status')).toBeTruthy();
  expect(request).toHaveBeenLastCalledWith('1', { return_station_id: 'b' });
  view.rerender(<Trip id="2" onQuote={onQuote} />);
  expect(view.queryByRole('status')).toBeNull();
});

it.each(['rental', 'status', 'owner'])('discards a pending quote after a change of %s', async (change) => {
  const { view, response, onQuote } = startQuote();
  if (change === 'owner') act(() => applyGrant(makeGrant(makeUser({ id: '2' })), false));
  if (change === 'rental') view.rerender(<Trip id="2" onQuote={onQuote} />);
  if (change === 'status') view.rerender(<Trip status="RETURN_PENDING" onQuote={onQuote} />);
  await act(async () => response.resolve({ data: quote }));
  expect(onQuote).not.toHaveBeenCalled();
  expect(view.queryByRole('status')).toBeNull();
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByText('Xem báo giá trả xe')).toBeNull();
});

it('keeps the newest quote when the previous station responds last', async () => {
  const { view, response, request, onQuote } = startQuote();
  fireEvent.click(view.getByRole('button', { name: /^B / }));
  const latest = { ...quote, return_station_id: 'b', total_amount: '12000.00' };
  request.mockResolvedValueOnce({ data: latest });
  fireEvent.click(view.getByText('Xem báo giá trả xe'));
  await view.findByRole('status');
  await act(async () => response.resolve({ data: quote }));
  expect(onQuote).toHaveBeenCalledOnce();
  expect(onQuote).toHaveBeenCalledWith(latest);
  expect(view.getByRole('status').textContent).toContain('12.000');
});

it('rejects a server quote for the wrong station', async () => {
  const { view, response, onQuote } = startQuote();
  await act(async () => response.resolve({ data: { ...quote, return_station_id: 'b' } }));
  expect(view.queryByRole('status')).toBeNull();
  expect(view.getByRole('alert').textContent).toContain('không khớp');
  expect(onQuote).not.toHaveBeenCalled();
});
