// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setTransportForTests } from './api.js';
import {
  BatteryMeter,
  EmptyState,
  ErrorState,
  formatStationOperatingHours,
  isLowBattery,
  LOW_BATTERY_PERCENT,
  Photo,
  Skeleton,
  StationSpacesBadge,
  StationVehicleBadge,
  ToneBadge,
} from './primitives.jsx';
import { FaqSourcePanel, faqSourceIdFromUrl } from './faqSource.jsx';

describe('primitives (shared UI kit)', () => {
  afterEach(() => cleanup());

  it('ErrorState renders the error message and fires onRetry', () => {
    const onRetry = vi.fn();
    render(<ErrorState error={new Error('Mạng lỗi')} onRetry={onRetry} />);

    expect(screen.getByRole('alert').textContent).toContain('Mạng lỗi');
    fireEvent.click(screen.getByText('Thử lại'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('ErrorState falls back to the default text without an error and hides retry without onRetry', () => {
    render(<ErrorState error={null} />);

    expect(screen.getByRole('alert').textContent).toContain('Vui lòng kiểm tra kết nối và thử lại.');
    expect(screen.queryByText('Thử lại')).toBeNull();
  });

  it('EmptyState renders title and text', () => {
    render(<EmptyState title="Chưa có giao dịch" text="Danh sách trống." />);

    expect(screen.getByText('Chưa có giao dịch')).toBeTruthy();
    expect(screen.getByText('Danh sách trống.')).toBeTruthy();
  });

  it('ToneBadge applies the tone class and renders children', () => {
    const { container } = render(<ToneBadge tone="warning">PIN 20%</ToneBadge>);

    const badge = container.querySelector('.badge-warning');
    expect(badge).toBeTruthy();
    expect(badge.textContent).toBe('PIN 20%');
  });

  it('Skeleton renders the requested number of cards', () => {
    const { container } = render(<Skeleton count={2} />);

    expect(container.querySelectorAll('.skeleton-card')).toHaveLength(2);
  });

  it('isLowBattery is strict below 40 (39 low, 40 and above not)', () => {
    expect(LOW_BATTERY_PERCENT).toBe(40);
    expect(isLowBattery(39)).toBe(true);
    expect(isLowBattery(40)).toBe(false);
    expect(isLowBattery(41)).toBe(false);
    expect(isLowBattery(100)).toBe(false);
    expect(isLowBattery(undefined)).toBe(false);
  });

  it('BatteryMeter marks the fill low below 40 and clamps the fill to 0-100%', () => {
    const { container, rerender } = render(<BatteryMeter batteryPercent={39} />);
    expect(container.querySelector('.battery-fill.low')).toBeTruthy();
    expect(container.querySelector('.battery-num').textContent).toBe('39%');

    rerender(<BatteryMeter batteryPercent={40} />);
    expect(container.querySelector('.battery-fill.low')).toBeNull();
    expect(container.querySelector('.battery-num').textContent).toBe('40%');

    rerender(<BatteryMeter batteryPercent={150} />);
    expect(container.querySelector('.battery-fill').style.getPropertyValue('--pct')).toBe('1');

    rerender(<BatteryMeter batteryPercent={0} label="—" />);
    expect(container.querySelector('.battery-fill.low')).toBeTruthy();
    expect(container.querySelector('.battery-num').textContent).toBe('—%');
  });

  it('formatStationOperatingHours slices to HH:MM, honours the separator, else 24/7', () => {
    const station = { opens_at: '06:00:00', closes_at: '22:30:00' };
    expect(formatStationOperatingHours(station)).toBe('06:00–22:30');
    expect(formatStationOperatingHours(station, ' – ')).toBe('06:00 – 22:30');
    expect(formatStationOperatingHours({ opens_at: '6:00', closes_at: '7:00' })).toBe('6:00–7:00');
    expect(formatStationOperatingHours({ opens_at: '06:00:00' })).toBe('24/7');
    expect(formatStationOperatingHours({ closes_at: '22:00:00' })).toBe('24/7');
    expect(formatStationOperatingHours({ opens_at: '', closes_at: '' })).toBe('24/7');
    expect(formatStationOperatingHours({})).toBe('24/7');
  });

  it('StationVehicleBadge shows remaining count above zero, else sold out', () => {
    const { container, rerender } = render(<StationVehicleBadge station={{ available_vehicle_count: 3 }} />);
    expect(container.querySelector('.badge-success').textContent).toBe('Còn 3 xe');

    rerender(<StationVehicleBadge station={{ available_vehicle_count: 0 }} />);
    expect(container.querySelector('.badge-warning').textContent).toBe('Tạm hết xe');

    rerender(<StationVehicleBadge station={{}} />);
    expect(container.querySelector('.badge-warning').textContent).toBe('Tạm hết xe');
  });

  it('StationSpacesBadge card variant only appears with space; detail variant always renders', () => {
    const { container, rerender } = render(<StationSpacesBadge station={{ available_spaces: 2 }} />);
    expect(container.querySelector('.badge-accent').textContent).toBe('Có chỗ trả');

    rerender(<StationSpacesBadge station={{ available_spaces: 0 }} />);
    expect(container.querySelector('.badge')).toBeNull();

    rerender(<StationSpacesBadge station={{ available_spaces: 2 }} variant="detail" />);
    expect(container.querySelector('.badge-success').textContent).toBe('Có 2 chỗ trả');

    rerender(<StationSpacesBadge station={{ available_spaces: 0 }} variant="detail" />);
    expect(container.querySelector('.badge-warning').textContent).toBe('Đầy chỗ trả');
  });

  it('faqSourceIdFromUrl extracts the last segment across URL shapes', () => {
    expect(faqSourceIdFromUrl('https://evride.vn/api/v1/faq/sources/42')).toBe('42');
    expect(faqSourceIdFromUrl('/faq/sources/42///')).toBe('42');
    expect(faqSourceIdFromUrl('/faq/sources/42?tab=1#top')).toBe('42');
    expect(faqSourceIdFromUrl('/faq/sources/42#top')).toBe('42');
    expect(faqSourceIdFromUrl('/faq/sources/a%20b')).toBe('a b');
    expect(faqSourceIdFromUrl('42')).toBe('42');
  });

  it('faqSourceIdFromUrl maps missing or segment-less URLs to empty', () => {
    expect(faqSourceIdFromUrl('')).toBe('');
    expect(faqSourceIdFromUrl(null)).toBe('');
    expect(faqSourceIdFromUrl(undefined)).toBe('');
    expect(faqSourceIdFromUrl('/')).toBe('');
  });

  it('Photo falls back to fallbackSrc when the primary image fails', () => {
    const { container } = render(<Photo src="primary.jpg" fallbackSrc="fallback.jpg" alt="" />);

    const img = container.querySelector('img');
    expect(img.getAttribute('src')).toBe('primary.jpg');
    fireEvent.error(img);
    expect(container.querySelector('img').getAttribute('src')).toBe('fallback.jpg');
  });
});

describe('FaqSourcePanel', () => {
  const calls = [];
  let handler = () => ({ status: 200, body: { data: 'Nội dung nguồn', meta: {} } });
  let restoreTransport;

  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' },
  });

  beforeAll(() => {
    restoreTransport = setTransportForTests(async (url) => {
      calls.push(url);
      const { status, body } = handler(url);
      return json(status, body);
    });
  });

  afterAll(() => restoreTransport());

  afterEach(() => {
    cleanup();
    calls.length = 0;
    handler = () => ({ status: 200, body: { data: 'Nội dung nguồn', meta: {} } });
  });

  const source = { url: '/faq/sources/42', title: 'Nguồn 42' };

  it('renders nothing and does not fetch while disabled or without a source id', () => {
    const { container, rerender } = render(<FaqSourcePanel source={source} enabled={false} />);
    expect(container.textContent).toBe('');
    rerender(<FaqSourcePanel source={{ url: '', title: 'X' }} enabled />);
    expect(container.textContent).toBe('');
    expect(calls).toEqual([]);
  });

  it('shows loading, then the fetched text in the inline panel', async () => {
    render(<FaqSourcePanel source={source} enabled />);
    expect(screen.getByText('Đang tải nguồn…')).toBeTruthy();
    expect(await screen.findByText('Nội dung nguồn')).toBeTruthy();
    expect(calls[0]).toContain('/faq/sources/42');
  });

  it('shows the empty-source text for an empty successful payload', async () => {
    handler = () => ({ status: 200, body: { data: '', meta: {} } });
    render(<FaqSourcePanel source={source} enabled />);
    expect(await screen.findByText('Nguồn không có nội dung.')).toBeTruthy();
  });

  it('shows the error message in the inline panel', async () => {
    handler = () => ({ status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } });
    render(<FaqSourcePanel source={source} enabled />);
    expect(await screen.findByText('boom')).toBeTruthy();
  });

  it('renderContent receives the settled state (support overlay shape)', async () => {
    render(
      <FaqSourcePanel
        source={source}
        enabled
        renderContent={({ loading, error, data }) => (loading ? null : <pre>{error ? error.message : String(data || '')}</pre>)}
      />,
    );
    expect(screen.queryByText('Nội dung nguồn')).toBeNull();
    expect(await screen.findByText('Nội dung nguồn')).toBeTruthy();
  });
});
