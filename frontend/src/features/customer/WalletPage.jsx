import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, captureIdentity, isSameIdentity } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import {
  invalidateForEvent,
  useMyTopups,
  useWallet,
  useWalletSummary,
  useWalletTransactions,
} from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { KpiRow, ModalHead, PageHead, StatusBadge, WALLET_TRANSACTIONS_PAGE_SIZE, paginationFor } from './shared.jsx';
import { ListShell } from './listShell.jsx';
import { isCreditWalletTransactionType, labelForWalletTransactionType, resolveStatus } from '../../lib/statusVocabulary.js';
import { promoDiscountLabel } from '../../lib/billing.js';
import { ERROR_MESSAGES_BY_CODE } from '../../utils/errorMessages.js';

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];
const TOPUP_MIN_AMOUNT = 10000;

// One validator for both the CTA label and the submit guard (they used to
// disagree: the CTA happily formatted amounts the submit then rejected).
function topUpAmountError(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0 || num > 9999999999.99 || Math.abs(num - Number(num.toFixed(2))) > 1e-9) {
    return 'Nhập số tiền hợp lệ (tối đa 2 chữ số thập phân).';
  }
  if (num < TOPUP_MIN_AMOUNT) {
    return 'Số tiền nạp tối thiểu là 10.000 ₫.';
  }
  return null;
}

// Segmented filter → backend `type` query value (undefined = all types).
const FILTERS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'topup', label: 'Nạp tiền', type: 'TOPUP' },
  { value: 'ride', label: 'Chuyến đi', type: 'RENTAL_PAYMENT' },
];

// Server-side `status` filter (undefined = all statuses).
const STATUS_FILTERS = [
  { value: '', label: 'Tất cả trạng thái' },
  ...['PENDING', 'SUCCESS', 'FAILED'].map((value) => ({
    value,
    label: resolveStatus('walletTransaction', value).label,
  })),
];


export default function WalletPage() {
  const [amount, setAmount] = useState('100000');
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState('all');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [voucherOpen, setVoucherOpen] = useState(false);
  const identityRef = useRef(null);

  // Overview's "Áp dụng mã ưu đãi" deep-links here via #vouchers.
  useEffect(() => {
    if (window.location.hash === '#vouchers') {
      document.getElementById('vouchers')?.scrollIntoView();
    }
  }, []);

  const walletQuery = useWallet();
  const wallet = walletQuery.data;
  const walletError = walletQuery.error;

  const summaryQuery = useWalletSummary();
  const summary = summaryQuery.data;

  const pendingTopupsQuery = useMyTopups({ status: 'PENDING', page: 1, page_size: 20 });
  const pendingTopups = pendingTopupsQuery.data ?? [];

  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [],
  );
  const promotions = promotionsQuery.data ?? [];
  const promosOk = promotionsQuery.data != null && !promotionsQuery.error;

  const activeFilter = FILTERS.find((item) => item.value === filter) ?? FILTERS[0];
  const txQuery = useWalletTransactions({ type: activeFilter.type, status: status || undefined, page, page_size: WALLET_TRANSACTIONS_PAGE_SIZE });
  // Previous page data stays mounted while a filter/page refetch is in flight
  // (useAsync keeps `data`); swapping in the skeleton collapsed the card
  // height on every filter click and made the whole page jump.
  const hasTxData = txQuery.data != null;
  const meta = txQuery.meta ?? {};
  const txLoading = txQuery.loading;
  const txError = txQuery.error;

  // Search runs over the loaded page (id / content / status / amount text).
  const visibleTx = useMemo(() => {
    const list = txQuery.data ?? [];
    const needle = search.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((item) => [
      String(item.id ?? ''),
      labelForWalletTransactionType(item.type) || '',
      resolveStatus('walletTransaction', item.status).label || '',
      formatMoney(item.amount),
    ].join(' ').toLowerCase().includes(needle));
  }, [txQuery.data, search]);

  const topUpForm = useSubmit(
    async () => {
      const data = await api.topUpWallet({ amount: Number(amount).toFixed(2) }, { scope: 'topup:me' });
      if (!isSameIdentity(identityRef.current)) {
        throw Object.assign(new Error('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'), { code: 'IDENTITY_CHANGED' });
      }
      return data;
    },
    {
      onSuccess: (data) => {
        invalidateForEvent('wallet-topped-up');
        setNotice({
          tone: 'pending',
          text: `Đã gửi yêu cầu nạp ${formatMoney(data.amount)}. Yêu cầu đang chờ nhân viên xác nhận. Số dư ví sẽ cập nhật sau khi được duyệt.`,
        });
        setPage(1);
      },
      messageForError: (error) => (!isSameIdentity(identityRef.current)
        ? 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'
        : error?.code === 'TOPUP_PENDING_LIMIT_EXCEEDED'
        ? ERROR_MESSAGES_BY_CODE.TOPUP_PENDING_LIMIT_EXCEEDED
        : error?.code === 'TOPUP_AMOUNT_TOO_LOW'
        ? ERROR_MESSAGES_BY_CODE.TOPUP_AMOUNT_TOO_LOW
        : error?.code === 'FEATURE_NOT_ENABLED'
        ? 'Nạp tiền demo đang bị tắt ở máy chủ. Liên hệ quản trị để bật DEMO_PAYMENTS_ENABLED.'
        : error?.message || 'Không nạp được tiền. Bấm lại để retry với cùng khóa an toàn.'),
    },
  );
  const topUp = () => {
    const error = topUpAmountError(amount);
    if (error) {
      topUpForm.setFormError(error);
      return undefined;
    }
    identityRef.current = captureIdentity();
    setNotice(null);
    return topUpForm.submit();
  };
  const busy = topUpForm.busy;
  const alert = notice ?? (topUpForm.formError ? { tone: 'error', text: topUpForm.formError } : null);

  const amountNum = Number(amount);
  const amountValid = topUpAmountError(amount) === null;

  const featuredPromo = promotions[0] ?? null;

  return (
    <div className="customer-page wal-page ev-stagger">
      <PageHead
        className="customer-page-head dash-head wal-head"
        title="Ví & giao dịch"
        sub="Quản lý số dư ví, nạp tiền nhanh và lịch sử thanh toán"
      />

      {walletError && (
        <section className="customer-card wal-error-card">
          <ErrorState error={walletError} onRetry={() => walletQuery.reload()} />
        </section>
      )}

      <KpiRow
        ariaLabel="Tổng quan ví"
        items={[
          {
            label: 'Số dư khả dụng',
            value: wallet ? formatMoney(wallet.balance) : '—',
            detail: 'Sẵn sàng thanh toán',
            modifier: 'balance',
            spotlight: true,
          },
          {
            label: 'Đã nạp tháng này',
            value: summary ? formatMoney(summary.topped_up_this_month) : '—',
            detail: summary?.pending_topup_count
              ? `Đang chờ duyệt: ${summary.pending_topup_count} yêu cầu`
              : 'Trong tháng hiện tại',
            spotlight: true,
          },
          {
            label: 'Đã chi tiêu',
            value: summary ? formatMoney(summary.spent_this_month) : '—',
            detail: 'Cước thuê, cọc và khấu trừ tháng này',
            spotlight: true,
          },
          {
            label: 'Ưu đãi khả dụng',
            value: promosOk ? `${promotions.length} mã` : '—',
            detail: promosOk ? 'Xem mục ưu đãi bên dưới' : 'Không tải được ưu đãi',
            spotlight: true,
          },
        ]}
      />

      <div className="wal-columns">
        <section className="wal-card" aria-label="Nạp tiền vào ví">
          <h2>Nạp tiền vào ví</h2>
          <p className="wal-hint">Luồng nạp tiền mô phỏng (DEMO), không thanh toán tiền thật. Yêu cầu được nhân viên xác nhận trước khi cộng vào số dư ví.</p>
          <div className="wal-segmented" role="group" aria-label="Mệnh giá nạp nhanh">
            {QUICK_AMOUNTS.map((value) => (
              <button
                type="button"
                key={value}
                className={amountNum === value ? 'is-active' : ''}
                aria-pressed={amountNum === value}
                onClick={() => setAmount(String(value))}
              >
                {formatMoney(value)}
              </button>
            ))}
          </div>
          <label className="wal-amount-field">
            <span>Số tiền khác</span>
            <input
              type="number"
              min={String(TOPUP_MIN_AMOUNT)}
              step="1000"
              value={amount}
              placeholder="Nhập số tiền khác (đ)"
              inputMode="decimal"
              aria-label="Nhập số tiền khác"
              onChange={(event) => setAmount(event.target.value)}
            />
            <small className="wal-hint">Tối thiểu 10.000 ₫</small>
          </label>
          <button type="button" className="wal-primary wal-cta" disabled={busy} onClick={topUp}>
            <Icon name="wallet" size={16} /> {busy ? 'Đang gửi yêu cầu…' : amountValid ? `Gửi yêu cầu nạp ${formatMoney(amountNum)}` : 'Gửi yêu cầu nạp tiền'}
          </button>
          {alert && <div className={`wal-alert${alert.tone === 'success' ? ' is-success' : alert.tone === 'pending' ? ' is-pending' : ''}`} role={alert.tone === 'error' ? 'alert' : 'status'}>{alert.text}</div>}
        </section>

        <section className="wal-card" id="vouchers" aria-label="Thanh toán và ưu đãi">
          <h2>Thanh toán &amp; Ưu đãi</h2>
          <h3 className="wal-subhead">Phương thức thanh toán</h3>
          <div className="wal-pay-row">
            <span className="wal-pay-icon" aria-hidden="true"><Icon name="wallet" size={18} /></span>
            <span className="wal-pay-main">
              <strong>Ví EVRide (nạp mô phỏng)</strong>
              <small>Số dư dùng để giữ xe và thanh toán chuyến đi</small>
            </span>
          </div>
          <h3 className="wal-subhead">Mã ưu đãi khả dụng</h3>
          <div className="wal-pay-row wal-voucher-row">
            <span className="wal-pay-icon" aria-hidden="true"><Icon name="gift" size={18} /></span>
            <span className="wal-pay-main">
              {featuredPromo ? (
                <>
                  <strong>{promoDiscountLabel(featuredPromo)} · {featuredPromo.code}</strong>
                  <small>{featuredPromo.description || 'Ưu đãi cho chuyến xe điện của bạn.'}</small>
                </>
              ) : (
                <>
                  <strong>Chưa có ưu đãi khả dụng</strong>
                  <small>Ưu đãi mới sẽ hiển thị tại đây khi có.</small>
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            className="wal-voucher-link"
            aria-haspopup="dialog"
            onClick={() => setVoucherOpen(true)}
          >
            Xem tất cả ưu đãi ({promosOk ? promotions.length : '—'}) <Icon name="arrowRight" size={14} />
          </button>
        </section>
      </div>

      {pendingTopups.length > 0 && (
        <section className="wal-card" aria-label="Yêu cầu nạp tiền đang chờ duyệt">
          <h2>Yêu cầu nạp tiền đang chờ duyệt</h2>
          <p className="wal-hint">Các yêu cầu dưới đây đang chờ nhân viên xác nhận trước khi cộng vào số dư ví.</p>
          <div className="wal-table-wrap">
            <table className="wal-table">
              <thead>
                <tr>
                  <th scope="col">Mã yêu cầu</th>
                  <th scope="col">Nội dung</th>
                  <th scope="col">Thời gian gửi</th>
                  <th scope="col" className="is-numeric">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {pendingTopups.map((req) => (
                  <tr key={req.id}>
                    <td className="wal-tx-id">#{req.id}</td>
                    <td>
                      <span className="wal-tx-content">
                        <strong>Yêu cầu nạp tiền</strong>
                        <small>Chờ nhân viên xác nhận</small>
                      </span>
                    </td>
                    <td>{formatDateTime(req.created_at)}</td>
                    <td className="wal-amount is-credit">+{formatMoney(Math.abs(Number(req.amount) || 0))}</td>
                    <td>
                      <StatusBadge domain="document" status="PENDING" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className={`wal-card wal-history-card${txLoading && hasTxData ? ' is-refetching' : ''}`} aria-label="Lịch sử giao dịch" aria-busy={txLoading || undefined}>
        <div className="wal-history-head">
          <h2>Lịch sử giao dịch</h2>
          <div className="wal-history-controls">
            <div className="wal-segmented is-filter" role="group" aria-label="Lọc giao dịch">
              {FILTERS.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  className={filter === item.value ? 'is-active' : ''}
                  aria-pressed={filter === item.value}
                  onClick={() => { setFilter(item.value); setPage(1); }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <select
              className="wal-status-select"
              aria-label="Lọc theo trạng thái giao dịch"
              value={status}
              onChange={(event) => { setStatus(event.target.value); setPage(1); }}
            >
              {STATUS_FILTERS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
            <input
              type="search"
              className="wal-search"
              value={search}
              placeholder="Tìm trong trang này: mã, nội dung…"
              aria-label="Tìm kiếm giao dịch trong trang hiện tại"
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
          </div>
        </div>
        <ListShell
          loading={status === 'PENDING' ? pendingTopupsQuery.loading : txLoading}
          error={status === 'PENDING' ? pendingTopupsQuery.error : txError}
          hasData={status === 'PENDING' ? pendingTopupsQuery.data != null : hasTxData}
          isEmpty={status === 'PENDING' ? (filter === 'ride' || pendingTopups.length === 0) : visibleTx.length === 0}
          onRetry={() => (status === 'PENDING' ? pendingTopupsQuery.reload() : txQuery.reload())}
          skeletonVariant="wallet"
          skeletonLabel="Đang tải giao dịch"
          empty={(
            <EmptyState
              title="Không tìm thấy giao dịch"
              text={
                status === 'PENDING'
                  ? 'Không có yêu cầu nạp tiền nào đang chờ duyệt.'
                  : search
                    ? 'Thử thay đổi từ khóa hoặc bộ lọc để xem các giao dịch khác.'
                    : 'Các giao dịch nạp tiền/thanh toán sẽ hiển thị tại đây.'
              }
            />
          )}
          pagination={status === 'PENDING' ? null : paginationFor(meta, WALLET_TRANSACTIONS_PAGE_SIZE, page, setPage, 'giao dịch')}
        >
          {status === 'PENDING' && filter !== 'ride' ? (
            <>
              <p className="wal-hint">
                Các giao dịch ví chỉ ghi nhận sau khi được duyệt; dưới đây là các yêu cầu nạp tiền đang chờ nhân viên xác nhận.
              </p>
              <div className="wal-table-wrap">
                <table className="wal-table">
                  <thead>
                    <tr>
                      <th scope="col">Mã yêu cầu</th>
                      <th scope="col">Nội dung</th>
                      <th scope="col">Thời gian gửi</th>
                      <th scope="col" className="is-numeric">Số tiền</th>
                      <th scope="col">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingTopups
                      .filter((req) => {
                        const needle = search.trim().toLowerCase();
                        if (!needle) return true;
                        return [String(req.id ?? ''), 'Yêu cầu nạp tiền', 'Đang xử lý', formatMoney(req.amount)]
                          .join(' ')
                          .toLowerCase()
                          .includes(needle);
                      })
                      .map((req) => (
                        <tr key={req.id}>
                          <td className="wal-tx-id">#{req.id}</td>
                          <td>
                            <span className="wal-tx-content">
                              <strong>Yêu cầu nạp tiền</strong>
                              <small>Chờ nhân viên xác nhận</small>
                            </span>
                          </td>
                          <td>{formatDateTime(req.created_at)}</td>
                          <td className="wal-amount is-credit">+{formatMoney(Math.abs(Number(req.amount) || 0))}</td>
                          <td>
                            <StatusBadge domain="walletTransaction" status="PENDING" />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="wal-table-wrap wal-tx-table-wrap">
              <table className="wal-table wal-tx-table" role="table" aria-label="Lịch sử giao dịch">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">Mã giao dịch</th>
                    <th scope="col" role="columnheader">Nội dung</th>
                    <th scope="col" role="columnheader">Thời gian</th>
                    <th scope="col" role="columnheader" className="is-numeric">Số tiền</th>
                    <th scope="col" role="columnheader">Trạng thái</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {visibleTx.map((item) => {
                    const isCredit = isCreditWalletTransactionType(item.type);
                    return (
                      <tr key={item.id} role="row">
                        <td role="cell" className="wal-tx-id" data-label="Mã giao dịch">{item.id}</td>
                        <td role="cell" data-label="Nội dung">
                          <span className="wal-tx-content">
                            <strong>{labelForWalletTransactionType(item.type)}</strong>
                            <small>Sau giao dịch: {formatMoney(item.balance_after)}</small>
                          </span>
                        </td>
                        <td role="cell" data-label="Thời gian">{formatDateTime(item.created_at)}</td>
                        <td role="cell" data-label="Số tiền" className={`wal-amount ${isCredit ? 'is-credit' : 'is-debit'}`}>
                          {isCredit ? `+${formatMoney(Math.abs(Number(item.amount) || 0))}` : `-${formatMoney(Math.abs(Number(item.amount) || 0))}`}
                        </td>
                        <td role="cell" data-label="Trạng thái">
                          <StatusBadge domain="walletTransaction" status={item.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </ListShell>
      </section>

      <Overlay open={voucherOpen} onClose={() => setVoucherOpen(false)} label="Ưu đãi khả dụng" className="wal-modal-panel">
        <div className="wal-modal">
          <ModalHead
            className="wal-modal-head"
            title={`Ưu đãi khả dụng (${promosOk ? promotions.length : '—'})`}
            sub={<p className="wal-modal-sub">Các mã khả dụng cho tài khoản của bạn.</p>}
            onClose={() => setVoucherOpen(false)}
            closeLabel="Đóng"
            iconSize={18}
            closeClassName="btn btn-ghost btn-icon"
          />
          <div className="wal-voucher-list">
            {promotions.map((promo) => (
              <div className="wal-voucher-item" key={promo.id}>
                <span className="wal-pay-main">
                  <strong>{promoDiscountLabel(promo)} · {promo.code}</strong>
                  <small>{promo.description || 'Ưu đãi cho chuyến xe điện của bạn.'}</small>
                </span>
              </div>
            ))}
            {!promosOk && !promotions.length && (
              <EmptyState title="Không tải được ưu đãi" text="Không tải được danh sách mã. Vui lòng tải lại trang để thử lại." />
            )}
            {promosOk && promotions.length === 0 && <EmptyState title="Chưa có ưu đãi" text="Chưa có mã ưu đãi nào khả dụng lúc này." />}
          </div>
        </div>
      </Overlay>
    </div>
  );
}
