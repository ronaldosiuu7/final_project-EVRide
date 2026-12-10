import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, setTransportForTests } from './api.js';

// In-memory transport adapter: stands in for the HTTP adapter at the seam.
const calls = [];
let handler = () => ({ status: 200, body: { data: null } });

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function idemKeyOf(callIndex) {
  return calls[callIndex].init.headers['Idempotency-Key'];
}

let restoreTransport;

beforeAll(async () => {
  restoreTransport = setTransportForTests(async (url, init) => {
    calls.push({ url, init });
    return json(...Object.values(handler(url, init)));
  });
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

describe('pagination meta', () => {
  it('returns the unified envelope for listStations and sends page/page_size', async () => {
    handler = () => ({ status: 200, body: { data: [{ id: '9' }], meta: { total: 45, page: 2, page_size: 20 } } });
    const result = await api.listStations({ page: 2, pageSize: 20 });
    expect(result.data).toEqual([{ id: '9' }]);
    expect(result.meta).toMatchObject({ total: 45, page: 2, page_size: 20 });
    expect(calls.at(-1).url).toContain('page=2');
    expect(calls.at(-1).url).toContain('page_size=20');
  });

  it('returns the unified envelope for an empty catalog', async () => {
    handler = () => ({ status: 200, body: { data: [], meta: { total: 0, page: 1, page_size: 100 } } });
    const result = await api.listVehicles();
    expect(result.data).toEqual([]);
    expect(result.meta).toMatchObject({ total: 0, page: 1, page_size: 100 });
  });

  it('returns the unified envelope for getStation without unwrapping', async () => {
    handler = () => ({ status: 200, body: { data: { id: 's1' }, meta: { request_id: 'r1' } } });
    await expect(api.getStation('s1')).resolves.toEqual({
      data: { id: 's1' },
      meta: { request_id: 'r1' },
    });
  });
});

describe('signal forwarding', () => {
  it('forwards signal on reads that previously had no signal path', async () => {
    handler = () => ({ status: 200, body: { data: {}, meta: {} } });
    const controller = new AbortController();
    await api.getWallet({ signal: controller.signal });
    expect(calls.at(-1).init.signal).toBe(controller.signal);
    await api.getInvoice('r1', { signal: controller.signal });
    expect(calls.at(-1).init.signal).toBe(controller.signal);
    await api.getReview('r1', { signal: controller.signal });
    expect(calls.at(-1).init.signal).toBe(controller.signal);
    await api.getGpsLatest('r1', { signal: controller.signal });
    expect(calls.at(-1).init.signal).toBe(controller.signal);
    await api.me({ signal: controller.signal });
    expect(calls.at(-1).init.signal).toBe(controller.signal);
  });
});

describe('searchPlaces', () => {
  it('calls the external adapter through the transport seam with signal', async () => {
    handler = () => ({ status: 200, body: [{ place_id: 1, display_name: 'Hoàn Kiếm' }] });
    const controller = new AbortController();
    await expect(api.searchPlaces('hoan kiem', { signal: controller.signal }))
      .resolves.toEqual([{ place_id: 1, display_name: 'Hoàn Kiếm' }]);
    expect(calls.at(-1).url).toContain('nominatim.openstreetmap.org/search');
    expect(calls.at(-1).url).toContain('q=hoan%20kiem');
    expect(calls.at(-1).init.signal).toBe(controller.signal);
  });

  it('rejects on a non-OK external response', async () => {
    handler = () => ({ status: 500, body: [{ place_id: 1 }] });
    await expect(api.searchPlaces('hoan kiem')).rejects.toMatchObject({ status: 500 });
  });
});

describe('normalized errors', () => {
  it('exposes status and code on conflicts', async () => {
    handler = () => ({ status: 409, body: { error: { code: 'VEHICLE_UNAVAILABLE', message: 'taken' } } });
    await expect(api.createRental({ vehicle_id: 'v1', pickup_station_id: 's1' }, { scope: 'rental:err1' }))
      .rejects.toMatchObject({ status: 409, code: 'VEHICLE_UNAVAILABLE', fieldErrors: {} });
  });

  it('maps 422 details to fieldErrors', async () => {
    handler = () => ({
      status: 422,
      body: { error: { code: 'VALIDATION_ERROR', message: 'bad', details: { fields: [{ field: 'amount', message: 'Sai số tiền' }] } } },
    });
    await expect(api.topUpWallet({ amount: '10.00' }, { scope: 'topup:err' }))
      .rejects.toMatchObject({ status: 422, fieldErrors: { amount: 'Sai số tiền' } });
  });
});

describe('idempotency ownership', () => {
  it('reuses the key on retry, clears it after success', async () => {
    let failuresLeft = 1;
    handler = () => (failuresLeft-- > 0
      ? { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } }
      : { status: 200, body: { data: { id: 'r1' } } });
    const payload = { vehicle_id: 'v9', pickup_station_id: 's9' };
    await expect(api.createRental(payload, { scope: 'rental:retry' })).rejects.toMatchObject({ status: 500 });
    const retryKey = idemKeyOf(calls.length - 1);
    await expect(api.createRental(payload, { scope: 'rental:retry' })).resolves.toEqual({ id: 'r1' });
    expect(idemKeyOf(calls.length - 1)).toBe(retryKey);
    await api.createRental(payload, { scope: 'rental:retry' });
    expect(idemKeyOf(calls.length - 1)).not.toBe(retryKey);
  });

  it('rotates the key when the payload changes under the same scope', async () => {
    handler = () => ({ status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } });
    await expect(api.createRental({ vehicle_id: 'v9', pickup_station_id: 's1' }, { scope: 'rental:rot' }))
      .rejects.toMatchObject({ status: 500 });
    const firstKey = idemKeyOf(calls.length - 1);
    await expect(api.createRental({ vehicle_id: 'v9', pickup_station_id: 's2' }, { scope: 'rental:rot' }))
      .rejects.toMatchObject({ status: 500 });
    expect(idemKeyOf(calls.length - 1)).not.toBe(firstKey);
  });

  it('derives the claim scope from the promotion id', async () => {
    let failuresLeft = 1;
    handler = () => (failuresLeft-- > 0
      ? { status: 500, body: { error: { code: 'SERVER_ERROR', message: 'boom' } } }
      : { status: 200, body: { data: { claimed: true } } });
    await expect(api.claimPromotion('p1')).rejects.toMatchObject({ status: 500 });
    const firstKey = idemKeyOf(calls.length - 1);
    await expect(api.claimPromotion('p1')).resolves.toEqual({ claimed: true });
    expect(idemKeyOf(calls.length - 1)).toBe(firstKey);
  });
});
