import React, { useState } from 'react';
import { api } from '../../lib/api.js';
import { useAsync } from '../../lib/useAsync.js';
import { useSubmit } from '../../lib/useSubmit.js';
import { invalidateWallet, useWallet } from '../../lib/customerResources.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { Pagination, WALLET_TRANSACTIONS_PAGE_SIZE } from './shared.jsx';

const QUICK_AMOUNTS = [50000, 100000, 200000, 500000];

const TYPE_LABELS = {
  TOPUP: 'Nạp tiền', WITHDRAW: 'Rút tiền', RENTAL_PAYMENT: 'Thanh toán thuê',
  RENTAL_DEPOSIT: 'Cọc giữ xe', RENTAL_REFUND: 'Hoàn cọc',
  COMPENSATION_PAYMENT: 'Bồi thường', COMPENSATION_REFUND: 'Hoàn bồi thường',
};

const STATUS_LABELS = { PENDING: 'Đang xử lý', SUCCESS: 'Thành công', FAILED: 'Thất bại' };

export default function WalletPage() {
  const [amount, setAmount] = useState('50000');
  const [notice, setNotice] = useState(null);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const walletQuery = useWallet();
  const wallet = walletQuery.data;
  const walletError = walletQuery.error;

  const txQuery = useAsync(
    ({ signal }) => api.getWalletTransactions(
      { type: type || undefined, status: status || undefined, page, page_size: WALLET_TRANSACTIONS_PAGE_SIZE },
      { signal },
    ),
    [type, status, page],
  );
  const tx = txQuery.data ?? [];
  const meta = txQuery.meta ?? {};
  const txLoading = txQuery.loading;
  const txError = txQuery.error;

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

  const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / WALLET_TRANSACTIONS_PAGE_SIZE));

  return (
    <div className="customer-page wal-grid ev-stagger">
      <header className="customer-page-head">
        <h1>Ví & giao dịch</h1>
        <p>Số dư và lịch sử giao dịch lấy trực tiếp từ backend EVRide</p>
      </header>

      <section className="wal-card is-featured">
        <h2>Số dư khả dụng</h2>
        {walletError && <ErrorState error={walletError} onRetry={() => walletQuery.reload()} />}
        {wallet && (
          <>
            <div className="wal-balance">
              <span>Tài khoản ví · {wallet.status}</span>
              <strong>{formatMoney(wallet.balance)}</strong>
            </div>
            <p className="wal-hint">Tiền cọc của chuyến thuê được hiển thị trong chi tiết chuyến, không nằm trong số dư ví.</p>
          </>
        )}
      </section>

      <section className="wal-card">
        <h2>Nạp tiền demo</h2>
        <p className="wal-hint">Đây là luồng nạp tiền mô phỏng (DEMO), không thanh toán tiền thật.</p>
        <div className="wal-quick" role="group" aria-label="Mệnh giá nhanh">
          {QUICK_AMOUNTS.map((value) => (
            <button type="button" key={value} className={Number(amount) === value ? 'is-active' : ''} onClick={() => setAmount(String(value))}>
              {formatMoney(value)}
            </button>
          ))}
        </div>
        <div className="wal-form">
          <label>Số tiền tùy chỉnh (VND)
            <input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
          </label>
          <button type="button" className="wal-primary" disabled={busy} onClick={topUp}>
            <Icon name="wallet" size={16} /> {busy ? 'Đang nạp…' : 'Nạp tiền demo'}
          </button>
        </div>
        {alert && <div className={`wal-alert ${alert.tone === 'success' ? 'is-success' : ''}`} role={alert.tone === 'error' ? 'alert' : 'status'}>{alert.text}</div>}
      </section>

      <section className="wal-card">
        <div className="wal-filters cust-filterbar">
          <h2>Lịch sử giao dịch</h2>
          <select aria-label="Lọc theo loại giao dịch" value={type} onChange={(event) => { setType(event.target.value); setPage(1); }}>
            <option value="">Tất cả loại</option>
            {Object.entries(TYPE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
          <select aria-label="Lọc theo trạng thái" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </div>
        {txLoading && <div role="status" aria-label="Đang tải giao dịch"><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>}
        {txError && <ErrorState error={txError} onRetry={() => txQuery.reload()} />}
        {!txLoading && !txError && tx.length === 0 && <EmptyState title="Chưa có giao dịch" text="Các giao dịch nạp tiền/thanh toán sẽ hiển thị tại đây." />}
        <div className="wal-list cust-list ev-stagger">
          {tx.map((item) => (
            <div className="wal-row" key={item.id}>
              <div className="wal-row-main">
                <strong>{TYPE_LABELS[item.type] || item.type} · {STATUS_LABELS[item.status] || item.status}</strong>
                <small>{formatDateTime(item.created_at)} · Sau: {formatMoney(item.balance_after)}</small>
              </div>
              <span className="wal-row-amount">{formatMoney(item.amount)}</span>
            </div>
          ))}
        </div>
        <Pagination
          page={page}
          totalPages={totalPages}
          total={meta.total}
          label="giao dịch"
          onPrev={() => setPage((n) => n - 1)}
          onNext={() => setPage((n) => n + 1)}
        />
      </section>
    </div>
  );
}
