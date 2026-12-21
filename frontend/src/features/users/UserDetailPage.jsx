import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  SelectField,
  StatusBadge,
  useToast,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import { useAuth } from '../../lib/auth.jsx';
import {
  getUser,
  getUserWallet,
  listUserWalletTransactions,
  updateWalletStatus,
} from '../../services/accountsApi';
import { getApiErrorMessage } from '../../utils/errorMessages';
import { formatDateTimeVN, formatVnd } from '../../utils/format';
import { getStatusLabel, STATUS_CONFIG } from '../../utils/statusConfig';
import { isPositiveIdString } from '../../utils/validation';
import UserEditModal from './UserEditModal';

const WALLET_TX_TYPE_OPTIONS = Object.keys(STATUS_CONFIG.walletTransactionType).map((key) => ({
  value: key,
  label: STATUS_CONFIG.walletTransactionType[key].label,
}));

export default function UserDetailPage() {
  const { userId } = useParams();
  const toast = useToast();
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';

  const [editing, setEditing] = useState(false);
  const [nextWalletStatus, setNextWalletStatus] = useState('');
  const [confirmWalletOpen, setConfirmWalletOpen] = useState(false);
  const [walletSaving, setWalletSaving] = useState(false);
  const [txType, setTxType] = useState('');
  const [txStatus, setTxStatus] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [txPageSize, setTxPageSize] = useState(20);

  useEffect(() => {
    setEditing(false);
    setNextWalletStatus('');
    setConfirmWalletOpen(false);
    setTxType('');
    setTxStatus('');
    setTxPage(1);
  }, [userId]);

  const validUserId = isPositiveIdString(userId);
  const userQuery = useApiQuery(({ signal }) => getUser(userId, { signal }), [userId], {
    enabled: validUserId,
  });
  const isCustomerTarget = userQuery.data?.role === 'CUSTOMER';
  const walletQuery = useApiQuery(
    ({ signal }) => getUserWallet(userId, { signal }),
    [userId],
    { enabled: Boolean(validUserId && isManager && isCustomerTarget) }
  );
  const walletTxQuery = useApiQuery(
    ({ signal }) =>
      listUserWalletTransactions(
        userId,
        {
          type: txType || undefined,
          status: txStatus || undefined,
          page: txPage,
          page_size: txPageSize,
        },
        { signal }
      ),
    [userId, txType, txStatus, txPage, txPageSize],
    { enabled: Boolean(validUserId && isManager && isCustomerTarget) }
  );

  if (!validUserId) {
    return (
      <div className="stack-md">
        <Link to="/admin/users">← Quay lại danh sách tài khoản</Link>
        <ErrorState error={{ code: 'INVALID_REQUEST', message: 'Mã tài khoản không hợp lệ.' }} />
      </div>
    );
  }
  if (userQuery.loading) return <LoadingState />;
  if (userQuery.error) return <ErrorState error={userQuery.error} onRetry={userQuery.reload} />;

  const targetUser = userQuery.data;
  if (!targetUser) return null;

  const wallet = walletQuery.data;

  const handleConfirmWalletStatus = async () => {
    if (!wallet || !nextWalletStatus) return;
    setWalletSaving(true);
    try {
      await updateWalletStatus(wallet.id, { status: nextWalletStatus });
      toast.success(`Đã chuyển trạng thái ví #${wallet.id} sang "${getStatusLabel('walletStatus', nextWalletStatus)}".`);
      setConfirmWalletOpen(false);
      walletQuery.reload();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setWalletSaving(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <Link to="/admin/users">← Quay lại danh sách tài khoản</Link>
          <h2>
            Tài khoản #{targetUser.id}: {targetUser.name}
          </h2>
        </div>
        <div className="page-header-actions">
          {targetUser.role === 'CUSTOMER' && (
            <>
              <Link to={`/admin/topups?customer_id=${targetUser.id}&status=`} className="btn">
                Xem yêu cầu nạp ví
              </Link>
              <Link to={`/admin/rentals?customer_id=${targetUser.id}`} className="btn">
                Xem chuyến thuê của khách
              </Link>
            </>
          )}
          {isManager && (
            <Button variant="primary" onClick={() => setEditing(true)}>
              Sửa / Khóa tài khoản
            </Button>
          )}
        </div>
      </div>

      <div className="card">
        <dl className="detail-grid">
          <div className="detail-item">
            <dt>Email</dt>
            <dd>{targetUser.email}</dd>
          </div>
          <div className="detail-item">
            <dt>Vai trò</dt>
            <dd>
              <StatusBadge domain="userRole" value={targetUser.role} />
            </dd>
          </div>
          <div className="detail-item">
            <dt>Trạng thái</dt>
            <dd>
              <StatusBadge domain="userStatus" value={targetUser.status} />
            </dd>
          </div>
          <div className="detail-item">
            <dt>Ngày tạo</dt>
            <dd>{formatDateTimeVN(targetUser.created_at)}</dd>
          </div>
        </dl>
      </div>

      <div className="card stack-md">
        <div className="card-header">
          <h3>Thông tin ví &amp; Lịch sử giao dịch ví</h3>
          {wallet && <StatusBadge domain="walletStatus" value={wallet.status} />}
        </div>

        {targetUser.role !== 'CUSTOMER' ? (
          <div className="alert alert-info">
            Tài khoản nhân sự vận hành không sử dụng ví thuê xe khách hàng.
          </div>
        ) : !isManager ? (
          <div className="alert alert-info">
            Chỉ tài khoản <strong>Quản lý</strong> mới có quyền xem số dư, lịch sử bút toán ví và thay đổi trạng thái ví khách hàng. Bạn vẫn có thể mở{' '}
            <Link to={`/admin/topups?customer_id=${targetUser.id}&status=`}>yêu cầu nạp ví của khách</Link> hoặc{' '}
            <Link to={`/admin/rentals?customer_id=${targetUser.id}`}>chuyến thuê của khách</Link>.
          </div>
        ) : walletQuery.loading ? (
          <LoadingState message="Đang tải thông tin ví..." />
        ) : walletQuery.error ? (
          <ErrorState error={walletQuery.error} onRetry={walletQuery.reload} />
        ) : wallet ? (
          <>
            <dl className="detail-grid">
              <div className="detail-item">
                <dt>Mã ví</dt>
                <dd>#{wallet.id}</dd>
              </div>
              <div className="detail-item">
                <dt>Số dư hiện tại (Tiền mô phỏng)</dt>
                <dd>
                  <strong>{formatVnd(wallet.balance)}</strong>
                </dd>
              </div>
              <div className="detail-item">
                <dt>Cập nhật lần cuối</dt>
                <dd>{formatDateTimeVN(wallet.updated_at)}</dd>
              </div>
            </dl>

            <div className="row-wrap">
              <SelectField
                label="Đổi trạng thái ví"
                value={nextWalletStatus || wallet.status}
                options={[
                  { value: 'ACTIVE', label: 'Đang hoạt động' },
                  { value: 'FROZEN', label: 'Tạm đóng băng' },
                  { value: 'LOCKED', label: 'Khóa ví' },
                ]}
                onChange={(e) => setNextWalletStatus(e.target.value)}
              />
              <Button
                variant="danger"
                disabled={!nextWalletStatus || nextWalletStatus === wallet.status}
                onClick={() => setConfirmWalletOpen(true)}
              >
                Áp dụng trạng thái ví
              </Button>
            </div>

            <div className="stack-md" style={{ marginTop: 8 }}>
              <h4>Lịch sử bút toán ví khách hàng</h4>

              <FilterBar
                onReset={() => {
                  setTxType('');
                  setTxStatus('');
                  setTxPage(1);
                }}
              >
                <SelectField
                  label="Loại giao dịch"
                  value={txType}
                  placeholder="Tất cả loại giao dịch"
                  options={WALLET_TX_TYPE_OPTIONS}
                  onChange={(e) => {
                    setTxType(e.target.value);
                    setTxPage(1);
                  }}
                />
                <SelectField
                  label="Trạng thái bút toán"
                  value={txStatus}
                  placeholder="Tất cả trạng thái"
                  options={[
                    { value: 'SUCCESS', label: 'Thành công' },
                    { value: 'PENDING', label: 'Đang xử lý' },
                    { value: 'FAILED', label: 'Thất bại' },
                  ]}
                  onChange={(e) => {
                    setTxStatus(e.target.value);
                    setTxPage(1);
                  }}
                />
              </FilterBar>

              <DataTable
                columns={[
                  { key: 'id', header: 'Mã bút toán', render: (tx) => `#${tx.id}` },
                  {
                    key: 'type',
                    header: 'Loại giao dịch',
                    render: (tx) => <StatusBadge domain="walletTransactionType" value={tx.type} />,
                  },
                  {
                    key: 'amount',
                    header: 'Số tiền',
                    align: 'right',
                    render: (tx) => <strong>{formatVnd(tx.amount)}</strong>,
                  },
                  {
                    key: 'balances',
                    header: 'Số dư trước → sau',
                    render: (tx) => `${formatVnd(tx.balance_before)} → ${formatVnd(tx.balance_after)}`,
                  },
                  {
                    key: 'rental_id',
                    header: 'Chuyến liên quan',
                    render: (tx) =>
                      tx.rental_id ? (
                        <Link to={`/admin/rentals/${tx.rental_id}`}>Chuyến #{tx.rental_id}</Link>
                      ) : (
                        '—'
                      ),
                  },
                  {
                    key: 'status',
                    header: 'Trạng thái',
                    render: (tx) => <StatusBadge domain="transactionStatus" value={tx.status} />,
                  },
                  {
                    key: 'created_at',
                    header: 'Thời điểm',
                    render: (tx) => formatDateTimeVN(tx.created_at, { withSeconds: true }),
                  },
                ]}
                rows={walletTxQuery.data || []}
                loading={walletTxQuery.loading}
                error={walletTxQuery.error}
                onRetry={walletTxQuery.reload}
                meta={walletTxQuery.meta}
                onPageChange={setTxPage}
                onPageSizeChange={(size) => {
                  setTxPageSize(size);
                  setTxPage(1);
                }}
                emptyTitle="Chưa có bút toán giao dịch ví phù hợp"
                emptyHint="Các giao dịch nạp tiền đã duyệt, thu cọc, thanh toán thuê và hoàn cọc dư sẽ hiển thị tại đây."
              />
            </div>
          </>
        ) : null}
      </div>

      {editing && (
        <UserEditModal
          user={targetUser}
          onClose={() => setEditing(false)}
          onSuccess={() => {
            setEditing(false);
            userQuery.reload();
          }}
        />
      )}

      <ConfirmDialog
        open={confirmWalletOpen}
        title="Xác nhận đổi trạng thái ví"
        message={`Chuyển ví #${wallet?.id} sang trạng thái "${getStatusLabel('walletStatus', nextWalletStatus)}"? Khi ví không ở trạng thái đang hoạt động, khách hàng sẽ không thể giữ xe, nhận xe hoặc thanh toán.`}
        confirmLabel="Xác nhận"
        loading={walletSaving}
        onCancel={() => setConfirmWalletOpen(false)}
        onConfirm={handleConfirmWalletStatus}
      />
    </div>
  );
}
