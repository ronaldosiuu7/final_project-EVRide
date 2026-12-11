import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { invalidateWallet, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { Pagination, WALLET_TRANSACTIONS_PAGE_SIZE } from './shared.jsx';
import { cardPointerFx } from '../../lib/pointerFx.js';

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];

const TYPE_LABELS = {
  TOPUP: 'Nạp tiền', WITHDRAW: 'Rút tiền', RENTAL_PAYMENT: 'Thanh toán thuê',
  RENTAL_DEPOSIT: 'Cọc giữ xe', RENTAL_REFUND: 'Hoàn cọc',
  COMPENSATION_PAYMENT: 'Bồi thường', COMPENSATION_REFUND: 'Hoàn bồi thường',
};

const STATUS_LABELS = { PENDING: 'Đang xử lý', SUCCESS: 'Thành công', FAILED: 'Thất bại' };
const STATUS_BADGES = { SUCCESS: 'badge-success', PENDING: 'badge-warning', FAILED: 'badge-danger' };
const CREDIT_TYPES = new Set(['TOPUP', 'RENTAL_REFUND', 'COMPENSATION_REFUND']);

// Segmented filter → backend `type` query value (undefined = all types).
const FILTERS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'topup', label: 'Nạp tiền', type: 'TOPUP' },
  { value: 'ride', label: 'Chuyến đi', type: 'RENTAL_PAYMENT' },
];

function promoDiscount(promo) {
  if (!promo) return '';
  return promo.discount_type === 'PERCENTAGE'
    ? `Giảm ${Number(promo.discount_value)}%`
    : `Giảm ${formatMoney(promo.discount_value)}`;
}

export default function WalletPage() {
  const [amount, setAmount] = useState('100000');
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [autoTopUp, setAutoTopUp] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [cardLast4, setCardLast4] = useState('4820');
  const [cardError, setCardError] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);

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
  const txQuery = useAsync(
    ({ signal }) => api.getWalletTransactions(
      { type: activeFilter.type, page, page_size: WALLET_TRANSACTIONS_PAGE_SIZE },
      { signal },
    ),
    [activeFilter.type, page],
  );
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
      TYPE_LABELS[item.type] || item.type || '',
      STATUS_LABELS[item.status] || item.status || '',
      formatMoney(item.amount),
    ].join(' ').toLowerCase().includes(needle));
  }, [tx, search]);

  const topUpForm = useSubmit(
    () => api.topUpWallet({ amount: Number(amount).toFixed(2) }, { scope: 'topup:me' }),
    {
      onSuccess: (data) => {
        invalidateWallet();
        setNotice({ tone: 'success', text: `Đã nạp demo ${formatMoney(data?.wallet_transaction?.amount || Number(amount).toFixed(2))}.` });
        if (page === 1) txQuery.reload();
        setPage(1);
      },
      messageForError: (error) => (error?.code === 'FEATURE_NOT_ENABLED'
        ? 'Nạp tiền demo đang bị tắt ở máy chủ. Liên hệ quản trị để bật DEMO_PAYMENTS_ENABLED.'
        : error?.message || 'Không nạp được tiền. Bấm lại để retry với cùng khóa an toàn.'),
    },
  );
  const topUp = () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || value > 9999999999.99 || Math.abs(value - Number(value.toFixed(2))) > 1e-9) {
      topUpForm.setFormError('Nhập số tiền từ 0,01 đến 9.999.999.999,99 với tối đa 2 chữ số thập phân.');
      return undefined;
    }
    setNotice(null);
    return topUpForm.submit();
  };
  const busy = topUpForm.busy;
  const alert = notice ?? (topUpForm.formError ? { tone: 'error', text: topUpForm.formError } : null);

  const amountNum = Number(amount);
  const amountValid = Number.isFinite(amountNum) && amountNum > 0;

  const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / WALLET_TRANSACTIONS_PAGE_SIZE));

  const featuredPromo = appliedPromo ?? promotions[0] ?? null;
  const featuredText = featuredPromo
    ? `${promoDiscount(featuredPromo)} · Áp dụng cho mọi chuyến`
    : 'Giảm 1.000 đ · Áp dụng cho mọi chuyến';

  const submitCardLink = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const digits = String(form.get('cardNumber') || '').replace(/\D/g, '');
    if (digits.length < 4) {
      setCardError('Nhập số thẻ tối thiểu 4 chữ số để liên kết.');
      return;
    }
    setCardError('');
    setCardLast4(digits.slice(-4));
    setLinkOpen(false);
    setNotice({ tone: 'success', text: `Đã liên kết thẻ •••• ${digits.slice(-4)} làm phương thức mặc định.` });
  };

  return (
    <div className="customer-page wal-page ev-stagger">
      <header className="customer-page-head dash-head wal-head">
        <div>
          <h1>Ví &amp; giao dịch</h1>
          <p>Quản lý số dư ví, nạp tiền nhanh và lịch sử thanh toán</p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          aria-haspopup="dialog"
          onClick={() => { setCardError(''); setLinkOpen(true); }}
        >
          + Liên kết thẻ
        </button>
      </header>

      {walletError && (
        <section className="customer-card wal-error-card">
          <ErrorState error={walletError} onRetry={() => walletQuery.reload()} />
        </section>
      )}

      <div className="dash-kpis wal-kpis" aria-label="Tổng quan ví">
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Số dư khả dụng</span>
          <strong className="wal-kpi-balance">{wallet ? formatMoney(wallet.balance) : '—'}</strong>
          <small>Sẵn sàng thanh toán</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Đã nạp tháng này</span>
          <strong>350.000 đ</strong>
          <small>+2 giao dịch nạp</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Đã chi tiêu</span>
          <strong>142.500 đ</strong>
          <small>6 chuyến hoàn tất</small>
        </div>
        <div className="dash-kpi ev-spotlight" {...cardPointerFx}>
          <span className="dash-kpi-label">Ưu đãi khả dụng</span>
          <strong>{promosOk ? `${promotions.length} mã` : '5 mã'}</strong>
          <small>Giảm tới 20.000 đ</small>
        </div>
      </div>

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
          <div className="wal-switch-row">
            <span id="wal-auto-label">Tự động nạp 100.000 đ khi dưới 50.000 đ</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoTopUp}
              aria-labelledby="wal-auto-label"
              className="wal-switch"
              onClick={() => setAutoTopUp((value) => !value)}
            />
          </div>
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
              <strong>VietQR / Thẻ nội địa •••• {cardLast4}</strong>
              <small>Dùng để nạp tiền vào ví</small>
            </span>
            <span className="badge badge-success">Mặc định</span>
          </div>
          <h3 className="wal-subhead">Mã ưu đãi khả dụng</h3>
          <div className="wal-pay-row wal-voucher-row">
            <span className="wal-pay-icon" aria-hidden="true"><Icon name="gift" size={18} /></span>
            <span className="wal-pay-main">
              <strong>{featuredText}</strong>
              <small>{featuredPromo?.code || 'Ưu đãi mẫu cho chuyến đi tiếp theo'}</small>
            </span>
            {appliedPromo ? (
              <span className="badge badge-success"><Icon name="check" size={13} /> Đã áp dụng</span>
            ) : (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => featuredPromo && setAppliedPromo(featuredPromo)}
              >
                Áp dụng
              </button>
            )}
          </div>
          <button
            type="button"
            className="wal-voucher-link"
            aria-haspopup="dialog"
            onClick={() => setVoucherOpen(true)}
          >
            Xem tất cả ưu đãi ({promosOk ? promotions.length : 5}) <Icon name="arrowRight" size={14} />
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
              placeholder="Tìm mã, nội dung…"
              aria-label="Tìm kiếm giao dịch"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        {txLoading && !hasTxData && <div className="wal-skeleton" role="status" aria-label="Đang tải giao dịch"><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
        {txError && !hasTxData && <ErrorState error={txError} onRetry={() => txQuery.reload()} />}
        {txError && hasTxData && (
          <div className="wal-alert" role="alert">
            Không tải được danh sách mới — đang hiển thị dữ liệu trước đó.{' '}
            <button type="button" className="wal-alert-retry" onClick={() => txQuery.reload()}>Thử lại</button>
          </div>
        )}
        {hasTxData && visibleTx.length === 0 && (
          <EmptyState
            title="Không tìm thấy giao dịch"
            text={search ? 'Thử thay đổi từ khóa hoặc bộ lọc để xem các giao dịch khác.' : 'Các giao dịch nạp tiền/thanh toán sẽ hiển thị tại đây.'}
          />
        )}
        {hasTxData && visibleTx.length > 0 && (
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
                  const isCredit = CREDIT_TYPES.has(item.type);
                  return (
                    <tr key={item.id}>
                      <td className="wal-tx-id">{item.id}</td>
                      <td>
                        <span className="wal-tx-content">
                          <strong>{TYPE_LABELS[item.type] || item.type}</strong>
                          <small>Sau giao dịch: {formatMoney(item.balance_after)}</small>
                        </span>
                      </td>
                      <td>{formatDateTime(item.created_at)}</td>
                      <td className={`wal-amount ${isCredit ? 'is-credit' : 'is-debit'}`}>
                        {isCredit ? `+${formatMoney(Math.abs(Number(item.amount) || 0))}` : `-${formatMoney(Math.abs(Number(item.amount) || 0))}`}
                      </td>
                      <td>
                        <span className={`badge ${STATUS_BADGES[item.status] || 'badge-neutral'}`}>
                          {STATUS_LABELS[item.status] || item.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={page}
          totalPages={totalPages}
          total={meta.total}
          label="giao dịch"
          onPrev={() => setPage((n) => n - 1)}
          onNext={() => setPage((n) => n + 1)}
        />
      </section>

      <Overlay open={linkOpen} onClose={() => setLinkOpen(false)} label="Liên kết thẻ thanh toán" className="wal-modal-panel">
        <form className="wal-modal" onSubmit={submitCardLink}>
          <div className="wal-modal-head">
            <div>
              <h2>Liên kết thẻ</h2>
              <p className="wal-modal-sub">Thẻ dùng để nạp tiền nhanh vào ví EVRide.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Đóng" onClick={() => setLinkOpen(false)}>
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="wal-card-number">Số thẻ</label>
            <input id="wal-card-number" name="cardNumber" className="form-input" inputMode="numeric" autoComplete="cc-number" placeholder="9704 0000 0000 4820" />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="wal-card-name">Tên trên thẻ</label>
            <input id="wal-card-name" name="cardName" className="form-input" autoComplete="cc-name" placeholder="NGUYEN VAN A" />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="wal-card-expiry">Ngày hết hạn</label>
            <input id="wal-card-expiry" name="cardExpiry" className="form-input" inputMode="numeric" autoComplete="cc-exp" placeholder="12/28" />
          </div>
          {cardError && <p className="form-error" role="alert">{cardError}</p>}
          <div className="wal-modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setLinkOpen(false)}>HUỶ</button>
            <button type="submit" className="btn btn-primary">Liên kết thẻ</button>
          </div>
        </form>
      </Overlay>

      <Overlay open={voucherOpen} onClose={() => setVoucherOpen(false)} label="Ưu đãi khả dụng" className="wal-modal-panel">
        <div className="wal-modal">
          <div className="wal-modal-head">
            <div>
              <h2>Ưu đãi khả dụng ({promosOk ? promotions.length : 5})</h2>
              <p className="wal-modal-sub">Chọn một mã để áp dụng cho chuyến đi tiếp theo.</p>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Đóng" onClick={() => setVoucherOpen(false)}>
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="wal-voucher-list">
            {promotions.map((promo) => {
              const applied = appliedPromo?.id === promo.id;
              return (
                <div className="wal-voucher-item" key={promo.id}>
                  <span className="wal-pay-main">
                    <strong>{promoDiscount(promo)} · {promo.code}</strong>
                    <small>{promo.description || 'Ưu đãi cho chuyến xe điện của bạn.'}</small>
                  </span>
                  {applied ? (
                    <span className="badge badge-success"><Icon name="check" size={13} /> Đã áp dụng</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => { setAppliedPromo(promo); setVoucherOpen(false); }}
                    >
                      Áp dụng
                    </button>
                  )}
                </div>
              );
            })}
            {!promosOk && !promotions.length && (
              <div className="wal-voucher-item">
                <span className="wal-pay-main">
                  <strong>Giảm 1.000 đ · Áp dụng cho mọi chuyến</strong>
                  <small>Ưu đãi mẫu cho chuyến đi tiếp theo.</small>
                </span>
                <span className="badge badge-warning">Đang tải</span>
              </div>
            )}
            {promosOk && promotions.length === 0 && <EmptyState title="Chưa có ưu đãi" text="Chưa có mã ưu đãi nào khả dụng lúc này." />}
          </div>
        </div>
      </Overlay>
    </div>
  );
}
