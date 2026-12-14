import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  formatDateTimeVN,
  formatDateVN,
  formatDurationSeconds,
  formatVnd,
  toIsoWithVietnamOffset,
} from '../src/utils/format.js';
import {
  isPositiveIdString,
  isValidMoneyString,
  mapApiFieldErrors,
  normalizeMoneyString,
  resolveIdempotencyKey,
  validateDateRange,
  validateOperatingHours,
} from '../src/utils/validation.js';
import { ERROR_MESSAGES_BY_CODE, getApiErrorMessage } from '../src/utils/errorMessages.js';
import {
  apiRequest,
  buildQuery,
  configurePlatformApi,
  encodeEntityId,
  getAccessToken,
  resetPlatformApi,
  resolveApiUrl,
} from '../src/integrations/apiClient.js';
import {
  downloadPrivateFileBlob,
  hasValidImageMagicBytes,
  normalizeDownloadPath,
  uploadEvidenceFile,
} from '../src/integrations/fileBridge.js';
import {
  approveTopupRequest,
  getTopupRequest,
  invalidateActiveEmployeesCache,
  listActiveEmployees,
  listTopupRequests,
  listUserWalletTransactions,
  rejectTopupRequest,
} from '../src/services/accountsApi.js';
import {
  getIdleTimeAnalytics,
  getInactiveCustomersAnalytics,
  getPeakHoursAnalytics,
} from '../src/services/analyticsApi.js';
import {
  IDLE_TIME_FIXTURE,
  INACTIVE_CUSTOMERS_FIXTURE,
  PEAK_HOURS_FIXTURE,
} from '../src/fixtures/analyticsFixtures.js';

test('formatVnd formats money strings accurately without float rounding loss', () => {
  assert.equal(formatVnd('10000.00'), '10.000đ');
  assert.equal(formatVnd('1234567.50'), '1.234.567,50đ');
  assert.equal(formatVnd('9999999999.99'), '9.999.999.999,99đ');
  assert.equal(formatVnd('0.00'), '0đ');
  assert.equal(formatVnd(null), '—');
  assert.equal(formatVnd(undefined), '—');
});

test('formatDateTimeVN, formatDateVN, and toIsoWithVietnamOffset convert Vietnam timezone', () => {
  assert.equal(formatDateVN('2026-11-19'), '19/11/2026');
  assert.equal(toIsoWithVietnamOffset('2026-11-19T14:30'), '2026-11-19T14:30:00+07:00');
  assert.equal(
    toIsoWithVietnamOffset('2026-11-19T14:30:15+07:00'),
    '2026-11-19T14:30:15+07:00'
  );
  const formatted = formatDateTimeVN('2026-11-19T07:30:00Z');
  assert.match(formatted, /19\/11\/2026/);
  assert.match(formatted, /14:30/);
  assert.equal(formatDurationSeconds(4800), '1 giờ 20 phút');
});

test('money, ID, date range, and operating hours validators match backend rules', () => {
  assert.equal(isValidMoneyString('10000.00'), true);
  assert.equal(isValidMoneyString('10000.5'), true);
  assert.equal(isValidMoneyString('-10.00'), false);
  assert.equal(isValidMoneyString('10.123'), false);

  assert.equal(normalizeMoneyString(' 10000 '), '10000.00');
  assert.equal(normalizeMoneyString('00350.5'), '350.50');
  assert.equal(normalizeMoneyString('abc'), null);

  assert.equal(isPositiveIdString('101'), true);
  assert.equal(isPositiveIdString('0'), false);
  assert.equal(isPositiveIdString('-5'), false);

  assert.equal(validateDateRange('', ''), '');
  assert.notEqual(validateDateRange('2026-11-01', ''), '');
  assert.notEqual(validateDateRange('2026-11-10', '2026-11-01'), '');
  assert.equal(validateDateRange('2026-11-01', '2026-11-10'), '');

  assert.deepEqual(validateOperatingHours('', ''), {
    error: '',
    opens_at: null,
    closes_at: null,
  });
  assert.notEqual(validateOperatingHours('06:00', '').error, '');
  assert.notEqual(validateOperatingHours('06:00', '06:00').error, '');
  assert.deepEqual(validateOperatingHours('22:00', '06:00'), {
    error: '',
    opens_at: '22:00:00',
    closes_at: '06:00:00',
  });

  assert.deepEqual(
    mapApiFieldErrors({
      details: {
        fields: [
          { field: 'battery_percent', message: 'Phải từ 0 đến 100' },
          { field: 'battery_percent', message: 'Duplicate' },
          { field: 'note', message: 'Bắt buộc' },
        ],
      },
    }),
    { battery_percent: 'Phải từ 0 đến 100', note: 'Bắt buộc' }
  );
});

test('resolveIdempotencyKey reuses same key for retries with identical payload and rotates on change', () => {
  let seq = 0;
  const fakeGen = () => `key-${++seq}`;
  const ref = { current: null };

  const k1 = resolveIdempotencyKey(ref, 'settle_501', { a: '1', b: '2' }, fakeGen);
  const k2 = resolveIdempotencyKey(ref, 'settle_501', { b: '2', a: '1' }, fakeGen);
  assert.equal(k1, 'key-1');
  assert.equal(k2, 'key-1');

  const k3 = resolveIdempotencyKey(ref, 'settle_501', { a: '1', b: '3' }, fakeGen);
  assert.equal(k3, 'key-2');

  ref.current = null;
  const k4 = resolveIdempotencyKey(ref, 'settle_501', { a: '1', b: '3' }, fakeGen);
  assert.equal(k4, 'key-3');
});

test('getApiErrorMessage and buildQuery handle backend error codes and query parameters', () => {
  assert.match(getApiErrorMessage({ code: 'FORBIDDEN' }), /quyền/i);
  assert.match(getApiErrorMessage({ code: 'INSUFFICIENT_BALANCE' }), /số dư/i);
  assert.match(getApiErrorMessage({ code: 'STALE_QUOTE' }), /hết hạn/i);
  assert.match(getApiErrorMessage({ code: 'ACCOUNT_DISABLED' }), /khóa/i);
  assert.match(getApiErrorMessage({ code: 'BILLING_CUTOFF_REQUIRED' }), /dừng cước/i);
  assert.match(getApiErrorMessage({ code: 'RATE_LIMITED', retryAfter: '12' }), /12 giây/);

  const qs = buildQuery({
    status: 'ACTIVE',
    empty: '',
    ignored: undefined,
    nil: null,
    has_space: true,
    page: 2,
  });
  assert.equal(qs, '?status=ACTIVE&has_space=true&page=2');
});

test('extended analytics fixtures and service adapters respect contract invariants', async () => {
  // Peak hours: 24 hours per station, included_trip_count matches sum, <= filtered_trip_count
  const cellSum = PEAK_HOURS_FIXTURE.items.reduce((acc, item) => acc + item.rental_count, 0);
  assert.equal(PEAK_HOURS_FIXTURE.included_trip_count, cellSum);
  assert.ok(PEAK_HOURS_FIXTURE.included_trip_count <= PEAK_HOURS_FIXTURE.filtered_trip_count);

  const byStation = new Map();
  for (const item of PEAK_HOURS_FIXTURE.items) {
    if (!byStation.has(item.station_id)) byStation.set(item.station_id, new Set());
    byStation.get(item.station_id).add(item.hour);
  }
  assert.ok(byStation.size <= 20);
  for (const hoursSet of byStation.values()) {
    assert.equal(hoursSet.size, 24);
  }

  // Idle time sorted descending + coverage constant
  assert.equal(IDLE_TIME_FIXTURE.coverage, 'OBSERVED_RETURN_PICKUP_PAIRS');
  for (let i = 1; i < IDLE_TIME_FIXTURE.items.length; i += 1) {
    assert.ok(
      IDLE_TIME_FIXTURE.items[i - 1].average_idle_minutes >=
        IDLE_TIME_FIXTURE.items[i].average_idle_minutes
    );
  }

  // Inactive customers sorted balance DESC, user_id ASC with positive balance
  const inactiveItems = INACTIVE_CUSTOMERS_FIXTURE.items;
  for (let i = 0; i < inactiveItems.length; i += 1) {
    assert.ok(Number(inactiveItems[i].balance) > 0);
    if (i > 0) {
      const prevBal = Number(inactiveItems[i - 1].balance);
      const curBal = Number(inactiveItems[i].balance);
      assert.ok(
        prevBal > curBal ||
          (prevBal === curBal && Number(inactiveItems[i - 1].user_id) < Number(inactiveItems[i].user_id))
      );
    }
  }

  // Date range validation throws 400 matching backend
  await assert.rejects(
    () => getPeakHoursAnalytics({ from_date: '2026-11-10', to_date: '2026-11-01' }),
    (err) => err.status === 400 && err.code === 'INVALID_DATE_RANGE'
  );
  await assert.rejects(
    () => getIdleTimeAnalytics({ from_date: '2026-11-01' }),
    (err) => err.status === 400 && err.code === 'DATE_RANGE_REQUIRED'
  );

  // Inactive customers accepts days in 14/30/60/90 and rejects invalid days
  const res30 = await getInactiveCustomersAnalytics({ days: 30, page: 1, page_size: 2 });
  assert.equal(res30.data.items.length, 2);
  assert.equal(res30.meta.total, inactiveItems.length);
  await assert.rejects(
    () => getInactiveCustomersAnalytics({ days: 7 }),
    (err) => err.status === 422 && err.code === 'VALIDATION_ERROR'
  );
});

test('apiClient reads synchronously configured Bearer token immediately without waiting for effects', async () => {
  const tokenRef = { current: null };
  let authInvalidCount = 0;
  configurePlatformApi({
    getAccessToken: () => tokenRef.current,
    customRequest: null,
    onAuthInvalid: () => {
      authInvalidCount += 1;
    },
  });

  // Simulate synchronous token assignment right before mounting child queries
  tokenRef.current = 'jwt_demo_sync_token';
  assert.equal(getAccessToken(), 'jwt_demo_sync_token');

  const originalFetch = globalThis.fetch;
  let capturedAuthHeader = null;
  globalThis.fetch = async (_url, options) => {
    capturedAuthHeader = options?.headers?.Authorization || null;
    return new Response(JSON.stringify({ data: { ok: true }, meta: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const res = await apiRequest('/analytics/financial-summary');
    assert.equal(capturedAuthHeader, 'Bearer jwt_demo_sync_token');
    assert.deepEqual(res.data, { ok: true });
    assert.equal(authInvalidCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    configurePlatformApi({ getAccessToken: () => null, customRequest: null, onAuthInvalid: null });
  }
});

test('apiRequest propagates AbortError without wrapping and listActiveEmployees caches merged staff/managers', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;

  globalThis.fetch = async (url, options) => {
    fetchCount += 1;
    if (options?.signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const role = String(url).includes('role=STAFF') ? 'STAFF' : 'MANAGER';
    return new Response(
      JSON.stringify({ data: [{ id: role === 'STAFF' ? '1' : '2', role, name: role }], meta: null }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => apiRequest('/vehicles', { signal: controller.signal }),
      (err) => err?.name === 'AbortError'
    );

    invalidateActiveEmployeesCache();
    fetchCount = 0;
    const first = await listActiveEmployees();
    assert.equal(first.data.length, 2);
    assert.equal(fetchCount, 2);

    const second = await listActiveEmployees();
    assert.equal(second.data.length, 2);
    assert.equal(fetchCount, 2); // served from TTL cache

    invalidateActiveEmployeesCache();
    const third = await listActiveEmployees();
    assert.equal(third.data.length, 2);
    assert.equal(fetchCount, 4);
  } finally {
    invalidateActiveEmployeesCache();
    globalThis.fetch = originalFetch;
  }
});

test('security hardening: same-origin URL enforcement, entity ID validation, timeout, file magic bytes, and 5xx masking', async () => {
  // 1. resolveApiUrl blocks cross-origin, protocol-relative, non-http schemes, and path traversal
  assert.throws(() => resolveApiUrl('https://evil.example/api/v1/users'), /EVRide|khác nguồn/i);
  assert.throws(() => resolveApiUrl('//evil.example/api/v1/users'), /khác nguồn/i);
  assert.throws(() => resolveApiUrl('javascript:alert(1)'), /Giao thức/i);
  assert.throws(() => resolveApiUrl('/users/../me'), /điều hướng/i);
  assert.throws(() => resolveApiUrl('/users/%2e%2e/me'), /điều hướng/i);
  assert.equal(resolveApiUrl('/users/12'), 'http://localhost:8000/api/v1/users/12');
  assert.equal(resolveApiUrl('/api/v1/files/45/download'), 'http://localhost:8000/api/v1/files/45/download');

  // 2. encodeEntityId strictly allows positive integers
  assert.equal(encodeEntityId('105'), '105');
  assert.throws(() => encodeEntityId('../me'));
  assert.throws(() => encodeEntityId('0'));
  assert.throws(() => encodeEntityId('12/admin'));

  // 3. normalizeDownloadPath restricts to /files/{id}/download
  assert.equal(normalizeDownloadPath('77'), '/files/77/download');
  assert.equal(normalizeDownloadPath('/api/v1/files/77/download'), '/files/77/download');
  assert.equal(normalizeDownloadPath('http://localhost:8000/api/v1/files/77/download'), '/files/77/download');
  assert.throws(() => normalizeDownloadPath('https://evil.example/files/77/download'));
  assert.throws(() => normalizeDownloadPath('/api/v1/users/me'));
  assert.throws(() => normalizeDownloadPath('/api/v1/files/../77/download'));

  // 4. Image magic bytes verification
  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const validJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const validWebp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const fakeSvg = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
  assert.equal(hasValidImageMagicBytes(validPng, 'image/png'), true);
  assert.equal(hasValidImageMagicBytes(validJpeg, 'image/jpeg'), true);
  assert.equal(hasValidImageMagicBytes(validWebp, 'image/webp'), true);
  assert.equal(hasValidImageMagicBytes(fakeSvg, 'image/png'), false);
  assert.equal(hasValidImageMagicBytes(validPng, 'image/jpeg'), false);

  // 5. uploadEvidenceFile & downloadPrivateFileBlob reject SVG/HTML MIME and spoofed MIME with HTML body
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  try {
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response(fakeSvg, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
    };

    const spoofedUpload = new File([fakeSvg], 'evil.png', { type: 'image/png' });
    await assert.rejects(
      () => uploadEvidenceFile(spoofedUpload),
      (err) => err.status === 415 && err.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
    assert.equal(fetchCalled, false);

    await assert.rejects(
      () => downloadPrivateFileBlob('10'),
      (err) => err.status === 415 && err.code === 'UNSUPPORTED_MEDIA_TYPE'
    );

    globalThis.fetch = async () =>
      new Response(fakeSvg, { status: 200, headers: { 'content-type': 'image/png' } });
    await assert.rejects(
      () => downloadPrivateFileBlob('10'),
      (err) => err.status === 415 && err.code === 'UNSUPPORTED_MEDIA_TYPE'
    );

    // 6. apiRequest timeout yields isTimeout & REQUEST_TIMEOUT
    globalThis.fetch = (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    await assert.rejects(
      () => apiRequest('/vehicles', { timeoutMs: 25 }),
      (err) => err.isTimeout === true && err.code === 'REQUEST_TIMEOUT'
    );
  } finally {
    globalThis.fetch = originalFetch;
    resetPlatformApi();
  }

  // 7. 5xx raw server errors (including 504 REQUEST_TIMEOUT) always use fixed safe messages
  const masked500 = getApiErrorMessage({
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'psycopg.OperationalError: password authentication failed at 10.0.0.5',
  });
  assert.doesNotMatch(masked500, /psycopg|10\.0\.0\.5|password/i);
  assert.match(masked500, /Hệ thống tạm thời gián đoạn/i);

  const masked504Timeout = getApiErrorMessage({
    status: 504,
    code: 'REQUEST_TIMEOUT',
    message: 'Upstream worker node-internal-02 timed out waiting for pool',
  });
  assert.equal(masked504Timeout, ERROR_MESSAGES_BY_CODE.REQUEST_TIMEOUT);
  assert.doesNotMatch(masked504Timeout, /node-internal-02|Upstream/i);

  // 8. index.html preserves origin Referer for OpenStreetMap tiles and avoids ignored meta nosniff
  const indexHtmlPath = fileURLToPath(new URL('../index.html', import.meta.url));
  const indexHtml = await fs.readFile(indexHtmlPath, 'utf8');
  assert.match(indexHtml, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin"\s*\/?>/i);
  assert.doesNotMatch(indexHtml, /http-equiv="X-Content-Type-Options"/i);
});

test('STAFF/MANAGER top-up approval and manager user wallet ledger follow PR #40/#43 strict contracts', async () => {
  const originalFetch = globalThis.fetch;
  configurePlatformApi({ getAccessToken: () => 'staff-ops-jwt' });

  const calls = [];
  let topup12Status = 'PENDING';

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    const method = init.method || 'GET';
    const headers = new Headers(init.headers || {});
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : null;
    calls.push({
      target,
      method,
      idem: headers.get('idempotency-key'),
      auth: headers.get('authorization'),
      body,
    });

    if (target.includes('/wallet-topup-requests?') && method === 'GET') {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: '12',
              wallet_id: '5',
              requested_by: '990001',
              amount: '150000.00',
              status: topup12Status,
              payment_mode: 'DEMO',
              created_at: '2026-11-25T10:30:00Z',
            },
          ],
          meta: { page: 1, page_size: 20, total: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (target.endsWith('/wallet-topup-requests/12') && method === 'GET') {
      return new Response(
        JSON.stringify({
          data: {
            id: '12',
            wallet_id: '5',
            requested_by: '990001',
            amount: '150000.00',
            status: topup12Status,
            payment_mode: 'DEMO',
          },
          meta: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (target.endsWith('/wallet-topup-requests/12/approve') && method === 'POST') {
      assert.deepEqual(body, {}, 'TopUpApproveRequest extra=forbid requires empty object body');
      if (topup12Status !== 'PENDING') {
        return new Response(
          JSON.stringify({
            error: {
              code: 'INVALID_STATE_TRANSITION',
              message: 'Yêu cầu nạp tiền đã được xử lý trước đó.',
            },
          }),
          { status: 409, headers: { 'content-type': 'application/json' } }
        );
      }
      topup12Status = 'APPROVED';
      return new Response(
        JSON.stringify({
          data: {
            id: '12',
            wallet_id: '5',
            requested_by: '990001',
            amount: '150000.00',
            status: 'APPROVED',
            payment_mode: 'DEMO',
            reviewed_by: '990006',
            wallet_transaction_id: '88',
            wallet_transaction: {
              id: '88',
              type: 'TOPUP',
              amount: '150000.00',
              balance_before: '50000.00',
              balance_after: '200000.00',
              status: 'SUCCESS',
            },
            wallet: {
              id: '5',
              user_id: '990001',
              balance: '200000.00',
              status: 'ACTIVE',
            },
          },
          meta: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (target.endsWith('/wallet-topup-requests/13/reject') && method === 'POST') {
      assert.deepEqual(Object.keys(body), ['reason']);
      return new Response(
        JSON.stringify({
          data: {
            id: '13',
            wallet_id: '5',
            requested_by: '990001',
            amount: '100000.00',
            status: 'REJECTED',
            payment_mode: 'DEMO',
            reviewed_by: '990006',
            rejection_reason: body.reason,
            wallet_transaction_id: null,
          },
          meta: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (target.includes('/users/990001/wallet/transactions') && method === 'GET') {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: '88',
              wallet_id: '5',
              amount: '150000.00',
              type: 'TOPUP',
              balance_before: '50000.00',
              balance_after: '200000.00',
              status: 'SUCCESS',
              created_at: '2026-11-25T10:35:00Z',
            },
          ],
          meta: { page: 1, page_size: 20, total: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected request: ${method} ${target}`);
  };

  try {
    const listRes = await listTopupRequests({
      status: 'PENDING',
      customer_id: '990001',
      page: 1,
      page_size: 20,
    });
    assert.equal(listRes.data.length, 1);
    assert.match(
      calls[0].target,
      /\/wallet-topup-requests\?status=PENDING&customer_id=990001&page=1&page_size=20$/
    );
    assert.equal(calls[0].auth, 'Bearer staff-ops-jwt');

    const detailRes = await getTopupRequest('12');
    assert.equal(detailRes.data.id, '12');

    const approvedRes = await approveTopupRequest('12', 'idem-staff-approve-12-0001');
    assert.equal(approvedRes.data.status, 'APPROVED');
    assert.equal(approvedRes.data.wallet.balance, '200000.00');
    assert.equal(calls[2].idem, 'idem-staff-approve-12-0001');

    // Second approve after state moved to APPROVED returns 409 INVALID_STATE_TRANSITION
    await assert.rejects(
      () => approveTopupRequest('12', 'idem-staff-approve-12-0002'),
      (err) => err.status === 409 && err.code === 'INVALID_STATE_TRANSITION'
    );

    const rejectedRes = await rejectTopupRequest(
      '13',
      { reason: '  Chưa xác nhận được yêu cầu nạp demo  ' },
      'idem-staff-reject-13-0001'
    );
    assert.equal(rejectedRes.data.status, 'REJECTED');
    assert.equal(rejectedRes.data.rejection_reason, 'Chưa xác nhận được yêu cầu nạp demo');

    const ledgerRes = await listUserWalletTransactions('990001', {
      type: 'TOPUP',
      status: 'SUCCESS',
      page: 1,
      page_size: 20,
    });
    assert.equal(ledgerRes.data.length, 1);
    assert.equal(ledgerRes.data[0].balance_after, '200000.00');

    // Invalid IDs are blocked client-side before hitting fetch
    const callCountBeforeInvalid = calls.length;
    assert.throws(() => approveTopupRequest('../12', 'idem-invalid'));
    assert.throws(() => listUserWalletTransactions('0', {}));
    assert.equal(calls.length, callCountBeforeInvalid);
  } finally {
    globalThis.fetch = originalFetch;
    resetPlatformApi();
  }
});
