import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { invalidateForEvent, useWallet, useWalletTransactions } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { KpiRow, StatusBadge, WALLET_TRANSACTIONS_PAGE_SIZE } from './shared.jsx';
import { ListShell } from './listShell.jsx';
import { isCreditWalletTransactionType, labelForWalletTransactionStatus, labelForWalletTransactionType } from '../../lib/statusVocabulary.js';
import { promoDiscountLabel } from '../../lib/billing.js';

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];

// One validator for both the CTA label and the submit guard (they used to
// disagree: the CTA happily formatted amounts the submit then rejected).
function topUpAmountError(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0 || num > 9999999999.99 || Math.abs(num - Number(num.toFixed(2))) > 1e-9) {
    return 'Nhập số tiền từ 0,01 đến 9.999.999.999,99 với tối đa 2 chữ số thập phân.';
  }
  return null;
}

// Segmented filter → backend `type` query value (undefined = all types).
const FILTERS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'topup', label: 'Nạp tiền', type: 'TOPUP' },
  { value: 'ride', label: 'Chuyến đi', type: 'RENTAL_PAYMENT' },
];


export default function WalletPage() {
  const [amount, setAmount] = useState('100000');
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [voucherOpen, setVoucherOpen] = useState(false);

  // Overview's "Áp dụng mã ưu đãi" deep-links here via #vouchers.
  useEffect(() => {
    if (window.location.hash === '#vouchers') {
      document.getElementById('vouchers')?.scrollIntoView();
    }
  }, []);

  const walletQuery = useWallet();
  const wallet = walletQuery.data;
  const walletError = walletQuery.error;

  const promotionsQuery = useAsync(
    ({ signal }) => api.promotions(undefined, { signal }),
    [],
  );
  const promotions = promotionsQuery.data ?? [];
  const promosOk = promotionsQuery.data != null && !promotionsQuery.error;

  const activeFilter = FILTERS.find((item) => item.value === filter) ?? FILTERS[0];
  const txQuery = useWalletTransactions({ type: activeFilter.type, page, page_size: WALLET_TRANSACTIONS_PAGE_SIZE });
  const tx = txQuery.data ?? [];
  // Previous page data stays mounted while a filter/page refetch is in flight
  // (useAsync keeps `data`); swapping in the skeleton collapsed the card
  // height on every filter click and made the whole page jump.
  const hasTxData = txQuery.data != null;
  const meta = txQuery.meta ?? {};
  const txLoading = txQuery.loading;
  const txError = txQuery.error;

  // Search runs over the loaded page (id / content / status / amount text).
  const visibleTx = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return tx;
    return tx.filter((item) => [
      String(item.id ?? ''),
      labelForWalletTransactionType(item.type) || '',
      labelForWalletTransactionStatus(item.status) || '',
      formatMoney(item.amount),
    ].join(' ').toLowerCase().includes(needle));
  }, [tx, search]);

  const topUpForm = useSubmit(
    () => api.topUpWallet({ amount: Number(amount).toFixed(2) }, { scope: 'topup:me' }),
    {
      onSuccess: (data) => {
        // Grouped event busts wallet + every transactions filter/page
        // variant (a current-entry reload alone would leave stale pages).
        invalidateForEvent('wallet-topped-up');
        setNotice({ tone: 'success', text: `Đã nạp demo ${formatMoney(data?.wallet_transaction?.amount || Number(amount).toFixed(2))}.` });
        setPage(1);
      },
      messageForError: (error) => (error?.code === 'FEATURE_NOT_ENABLED'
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
    setNotice(null);
    return topUpForm.submit();
  };
  const busy = topUpForm.busy;
  const alert = notice ?? (topUpForm.formError ? { tone: 'error', text: topUpForm.formError } : null);

  const amountNum = Number(amount);
  const amountValid = topUpAmountError(amount) === null;

  const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / WALLET_TRANSACTIONS_PAGE_SIZE));

  const featuredPromo = promotions[0] ?? null;

  return (
    <div className="customer-page wal-page ev-stagger">
      <header className="customer-page-head dash-head wal-head">
        <div>
          <h1>Ví &amp; giao dịch</h1>
          <p>Quản lý số dư ví, nạp tiền nhanh và lịch sử thanh toán</p>
        </div>
      </header>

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
          { label: 'Đã nạp tháng này', value: '—', detail: 'Chưa có số liệu tổng hợp', spotlight: true },
          { label: 'Đã chi tiêu', value: '—', detail: 'Chưa có số liệu tổng hợp', spotlight: true },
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
          <p className="wal-hint">Luồng nạp tiền mô phỏng (DEMO), không thanh toán tiền thật.</p>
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
              min="0.01"
              step="0.01"
              value={amount}
              placeholder="Nhập số tiền khác (đ)"
              inputMode="decimal"
              aria-label="Nhập số tiền khác"
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <button type="button" className="wal-primary wal-cta" disabled={busy} onClick={topUp}>
            <Icon name="wallet" size={16} /> {busy ? 'Đang nạp…' : amountValid ? `Nạp ${formatMoney(amountNum)} ngay` : 'Nạp tiền ngay'}
          </button>
          {alert && <div className={`wal-alert ${alert.tone === 'success' ? 'is-success' : ''}`} role={alert.tone === 'error' ? 'alert' : 'status'}>{alert.text}</div>}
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
          loading={txLoading}
          error={txError}
          hasData={hasTxData}
          isEmpty={visibleTx.length === 0}
          onRetry={() => txQuery.reload()}
          skeletonVariant="wallet"
          skeletonLabel="Đang tải giao dịch"
          empty={(
            <EmptyState
              title="Không tìm thấy giao dịch"
              text={search ? 'Thử thay đổi từ khóa hoặc bộ lọc để xem các giao dịch khác.' : 'Các giao dịch nạp tiền/thanh toán sẽ hiển thị tại đây.'}
            />
          )}
          pagination={{
            page,
            totalPages,
            total: meta.total,
            label: 'giao dịch',
            onPrev: () => setPage((n) => n - 1),
            onNext: () => setPage((n) => n + 1),
          }}
        >
          <div className="wal-table-wrap">
            <table className="wal-table">
              <thead>
                <tr>
                  <th scope="col">Mã giao dịch</th>
                  <th scope="col">Nội dung</th>
                  <th scope="col">Thời gian</th>
                  <th scope="col" className="is-numeric">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {visibleTx.map((item) => {
                  const isCredit = isCreditWalletTransactionType(item.type);
                  return (
                    <tr key={item.id}>
                      <td className="wal-tx-id">{item.id}</td>
                      <td>
                        <span className="wal-tx-content">
                          <strong>{labelForWalletTransactionType(item.type)}</strong>
                          <small>Sau giao dịch: {formatMoney(item.balance_after)}</small>
                        </span>
                      </td>
                      <td>{formatDateTime(item.created_at)}</td>
                      <td className={`wal-amount ${isCredit ? 'is-credit' : 'is-debit'}`}>
                        {isCredit ? `+${formatMoney(Math.abs(Number(item.amount) || 0))}` : `-${formatMoney(Math.abs(Number(item.amount) || 0))}`}
                      </td>
                      <td>
                        <StatusBadge domain="walletTransaction" status={item.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </ListShell>
      </section>

      <Overlay open={voucherOpen} onClose={() => setVoucherOpen(false)} label="Ưu đãi khả dụng" className="wal-modal-panel">
        <div className="wal-modal">
          <div className="wal-modal-head">
            <div>
              <h2>Ưu đãi khả dụng ({promosOk ? promotions.length : '—'})</h2>
              <p className="wal-modal-sub">Các mã khả dụng cho tài khoản của bạn.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Đóng" onClick={() => setVoucherOpen(false)}>
              <Icon name="close" size={18} />
            </button>
          </div>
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
