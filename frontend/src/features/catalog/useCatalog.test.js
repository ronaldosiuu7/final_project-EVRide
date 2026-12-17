// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../lib/api.js';
import { installTransport } from '../../lib/test-utils.js';
import {
  useAllStations,
  useAllVehicles,
  useResolvedStationNames,
  useStationById,
  useVehicleDetail,
  useVehicleNameMap,
} from './useCatalog.js';

// In-memory transport adapter, same seam as stationCatalog.test.js.
let calls = [];
let handler = () => ({ status: 200, body: { data: null } });

let restoreTransport;

beforeAll(async () => {
  const transport = installTransport((url, init) => handler(url, init));
  restoreTransport = transport.restore;
  calls = transport.calls;
  handler = (url) => {
    if (url.includes('/auth/login')) {
      return { status: 200, body: { data: { access_token: 'tok', session_id: 's1', user: { id: '1', role: 'CUSTOMER' } } } };
    }
    if (url.includes('/users/me')) {
      return { status: 200, body: { data: { id: '1', role: 'CUSTOMER' } } };
    }
    return { status: 200, body: { data: null } };
  };
  await api.login({ email: 'a@b.c', password: 'secret' });
  calls.length = 0;
});

afterAll(() => restoreTransport());

const mounted = [];

function mount(hookFn) {
  const hook = renderHook(hookFn);
  mounted.push(hook);
  return hook;
}

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
});

function sweepPage(data) {
  return { status: 200, body: { data, meta: { total: data.length, page: 1, page_size: 100 } } };
}

describe('useAllStations / useAllVehicles', () => {
  it('transitions loading -> data for the stations sweep', async () => {
    handler = () => sweepPage([{ id: 's1', name: 'One' }, { id: 's2', name: 'Two' }]);
    const hook = mount(() => useAllStations());

    expect(hook.result.current.loading).toBe(true);
    expect(hook.result.current.data).toBeNull();

    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.data).toEqual([{ id: 's1', name: 'One' }, { id: 's2', name: 'Two' }]);
    expect(hook.result.current.error).toBeNull();
  });

  it('passes the useAsync signal to the transport and aborts it on unmount', async () => {
    // Hook-level {signal} lock (wave2-T5-review §2-3): hang the response body
    // so the loader stays in flight, then unmount and observe the abort.
    handler = () => new Response(new ReadableStream({ pull() {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const before = calls.length;
    const hook = mount(() => useAllStations());
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));

    const signal = calls[before].init?.signal;
    expect(signal).toBeTruthy();
    expect(signal.aborted).toBe(false);

    hook.unmount();
    expect(signal.aborted).toBe(true);
    expect(hook.result.current.loading).toBe(true);
    expect(hook.result.current.data).toBeNull();
  });

  it('does not fetch when disabled', () => {
    const before = calls.length;
    handler = () => sweepPage([]);
    const hook = mount(() => useAllStations({ enabled: false }));

    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.data).toBeNull();
    expect(calls.slice(before)).toHaveLength(0);
  });

  it('useAllVehicles sweeps vehicles', async () => {
    handler = () => sweepPage([{ id: 'v1', name: 'Xe 1' }]);
    const hook = mount(() => useAllVehicles());

    await waitFor(() => expect(hook.result.current.data).toEqual([{ id: 'v1', name: 'Xe 1' }]));
  });
});

describe('useStationById / useVehicleDetail', () => {
  it('does not fetch for a falsy id (0) on either hook', () => {
    const before = calls.length;
    handler = () => sweepPage([]);
    const stationHook = mount(() => useStationById(0));
    const vehicleHook = mount(() => useVehicleDetail(0));

    expect(stationHook.result.current.loading).toBe(false);
    expect(stationHook.result.current.data).toBeNull();
    expect(vehicleHook.result.current.loading).toBe(false);
    expect(vehicleHook.result.current.data).toBeNull();
    expect(calls.slice(before)).toHaveLength(0);
  });

  it('refetches when refreshKey changes even though the id stays the same', async () => {
    let stationName = 'Station One';
    let refreshKey = 'r1';
    handler = (url) => {
      if (url.includes('/stations/')) {
        return { status: 200, body: { data: { id: '1', name: stationName } } };
      }
      return sweepPage([]);
    };
    const hook = mount(() => useStationById('1', { refreshKey }));
    await waitFor(() => expect(hook.result.current.data?.name).toBe('Station One'));
    const callsBefore = calls.filter((c) => c.url.includes('/stations/1')).length;

    stationName = 'Station Renamed';
    refreshKey = 'r2';
    hook.rerender();

    await waitFor(() => expect(hook.result.current.data?.name).toBe('Station Renamed'));
    expect(calls.filter((c) => c.url.includes('/stations/1')).length).toBeGreaterThan(callsBefore);
  });
});

describe('useVehicleNameMap', () => {
  it('derives the id -> name map from the vehicles sweep', async () => {
    handler = () => sweepPage([{ id: 1, name: 'Xe A' }, { id: 'v2', name: 'Xe B' }]);
    const hook = mount(() => useVehicleNameMap());

    await waitFor(() => expect(hook.result.current.data).toEqual({ 1: 'Xe A', v2: 'Xe B' }));
  });
});

describe('useResolvedStationNames', () => {
  it('does not fetch for empty ids', () => {
    const before = calls.length;
    handler = () => sweepPage([{ id: 's1', name: 'One' }]);
    const hook = mount(() => useResolvedStationNames([]));

    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.data).toBeNull();
    expect(calls.slice(before)).toHaveLength(0);
  });

  it('resolves names for wanted ids and omits unknown ones', async () => {
    handler = (url) => {
      const detail = url.match(/\/stations\/([^/?]+)/);
      if (detail) {
        return detail[1] === 's1'
          ? { status: 200, body: { data: { id: 's1', name: 'One' } } }
          : { status: 404, body: { message: 'missing' } };
      }
      return sweepPage([{ id: 's1', name: 'One' }, { id: 's2', name: 'Two' }]);
    };
    const hook = mount(() => useResolvedStationNames(['s1', 's9']));

    await waitFor(() => expect(hook.result.current.data).toEqual({ s1: 'One' }));
  });
});
