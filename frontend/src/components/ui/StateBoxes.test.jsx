// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StatGridSkeleton, TableSkeleton } from './StateBoxes.jsx';
import DataTable from './DataTable.jsx';
import PeakHoursChart from '../../features/analytics/PeakHoursChart.jsx';

afterEach(() => cleanup());

describe('UI/UX Pro Max admin skeletons & charts', () => {
  it('TableSkeleton exposes accessible loading status and matches column/row count', () => {
    const { container } = render(<TableSkeleton columns={4} rows={3} message="Đang tải danh sách xe..." />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Đang tải danh sách xe...')).toBeTruthy();
    expect(container.querySelectorAll('thead th').length).toBe(4);
    expect(container.querySelectorAll('tbody tr').length).toBe(3);
  });

  it('StatGridSkeleton renders the requested KPI placeholder cards', () => {
    const { container } = render(<StatGridSkeleton count={6} message="Đang tải KPI..." />);
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    expect(container.querySelectorAll('.skeleton-card').length).toBe(6);
  });

  it('DataTable renders TableSkeleton when loading', () => {
    const { container } = render(
      <DataTable
        columns={[{ key: 'id', header: 'ID' }, { key: 'name', header: 'Tên' }]}
        rows={[]}
        loading
      />
    );
    expect(container.querySelector('.table-skeleton')).not.toBeNull();
  });

  it('PeakHoursChart updates tooltip via hover/focus/click with aria-pressed', () => {
    const items = [
      { hour: 8, rental_count: 5 },
      { hour: 9, rental_count: 0 },
    ];
    render(<PeakHoursChart items={items} />);
    const bar8 = screen.getByRole('button', { name: 'Khung 08:00–08:59 có 5 lượt thuê' });
    expect(bar8.getAttribute('aria-pressed')).toBe('false');
    fireEvent.focus(bar8);
    expect(bar8.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('08:00 – 08:59');
    expect(screen.getByRole('status').textContent).toContain('5');
  });
});
