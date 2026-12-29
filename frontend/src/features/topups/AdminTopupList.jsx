import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  FilterBar,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import useDebouncedValue from '../../hooks/useDebouncedValue';
import useUserLookupMap from '../../hooks/useUserLookupMap';
import {
  listActiveEmployees,
  listTopupRequests,
} from '../../services/accountsApi';
import { buildIdMap, getUserDisplay } from '../../utils/entityDisplay';
import { formatDateTimeVN, formatVnd } from '../../utils/format';
import { isPositiveIdString } from '../../utils/validation';
import {
  AdminTopupDetailModal,
  ApproveTopupModal,
  RejectTopupModal,
} from './TopupReviewModals';

export default function AdminTopupList() {
  const [searchParams] = useSearchParams();
  const initialStatus = searchParams.has('status') ? searchParams.get('status') || '' : 'PENDING';
  const [status, setStatus] = useState(initialStatus);
  const [customerId, setCustomerId] = useState(searchParams.get('customer_id') || '');
  const debouncedCustomerId = useDebouncedValue(customerId, 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [detailTarget, setDetailTarget] = useState(null);
  const [approveTarget, setApproveTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);

  const trimmedCustomerInput = debouncedCustomerId.trim();
  const invalidCustomerFilter =
    trimmedCustomerInput !== '' && !isPositiveIdString(trimmedCustomerInput);

  const topupsQuery = useApiQuery(
    ({ signal }) =>
      listTopupRequests(
        {
          status: status || undefined,
          customer_id: isPositiveIdString(trimmedCustomerInput) ? trimmedCustomerInput : undefined,
          page,
          page_size: pageSize,
        },
        { signal }
      ),
    [status, trimmedCustomerInput, page, pageSize],
    { enabled: !invalidCustomerFilter }
  );

  const referencedCustomerIds = (topupsQuery.data || []).map((r) => r?.requested_by);
  const { userMap } = useUserLookupMap(referencedCustomerIds, { role: 'CUSTOMER' });
  const employeesQuery = useApiQuery(({ signal }) => listActiveEmployees({ signal }), []);

  const employeeMap = buildIdMap(employeesQuery.data || []);

  const resetFilters = () => {
    setStatus('PENDING');
    setCustomerId('');
    setPage(1);
  };

  const columns = [
    {
      key: 'id',
      header: 'Yêu cầu',
      render: (r) => (
        <div>
          <strong>#{r.id}</strong>
          <div className="muted">Ví #{r.wallet_id} · Tiền mô phỏng</div>
        </div>
      ),
    },
    {
      key: 'requested_by',
      header: 'Khách hàng',
      render: (r) => {
        const customer = getUserDisplay(userMap, r.requested_by, 'Khách hàng');
        return (
          <div>
            <Link to={`/admin/users/${r.requested_by}`}>
              <strong>{customer.primary}</strong>
            </Link>
            {customer.secondary && <div className="muted">{customer.secondary}</div>}
          </div>
        );
      },
    },
    {
      key: 'amount',
      header: 'Số tiền yêu cầu',
      align: 'right',
      render: (r) => <strong>{formatVnd(r.amount)}</strong>,
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (r) => <StatusBadge domain="topupStatus" value={r.status} />,
    },
    {
      key: 'created_at',
      header: 'Thời điểm gửi',
      render: (r) => formatDateTimeVN(r.created_at, { withSeconds: true }),
    },
    {
      key: 'review_info',
      header: 'Thông tin xử lý',
      render: (r) => {
        if (r.status === 'PENDING') {
          return <span className="muted">Chờ nhân viên xác nhận</span>;
        }
        const reviewer = r.reviewed_by
          ? getUserDisplay(employeeMap, r.reviewed_by, 'Nhân sự')
          : null;
        return (
          <div>
            <div>
              {reviewer ? reviewer.primary : '—'}
              {r.reviewed_at ? ` · ${formatDateTimeVN(r.reviewed_at)}` : ''}
            </div>
            {r.status === 'APPROVED' && r.wallet_transaction_id && (
              <div className="muted">Bút toán ví #{r.wallet_transaction_id}</div>
            )}
            {r.status === 'REJECTED' && r.rejection_reason && (
              <div className="muted">Lý do: {r.rejection_reason}</div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Thao tác',
      render: (r) => (
        <div className="action-group">
          <Button size="sm" onClick={() => setDetailTarget(r)}>
            Chi tiết
          </Button>
          {r.status === 'PENDING' && (
            <>
              <Button size="sm" variant="primary" onClick={() => setApproveTarget(r)}>
                Duyệt
              </Button>
              <Button size="sm" variant="danger" onClick={() => setRejectTarget(r)}>
                Từ chối
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h2>Duyệt yêu cầu nạp tiền ví</h2>
          <p className="muted">
            Xác nhận hoặc từ chối các yêu cầu nạp tiền mô phỏng do khách hàng gửi lên. Số dư ví chỉ tăng sau khi yêu cầu được duyệt thành công.
          </p>
        </div>
      </div>

      <div className="alert alert-info">
        <strong>Lưu ý chế độ Tiền mô phỏng:</strong> Hệ thống V1 sử dụng ví tiền mô phỏng phục vụ vận hành và kiểm thử; không kết nối ngân hàng, mã QR hay cổng thanh toán tiền thật.
      </div>

      <FilterBar onReset={resetFilters}>
        <SelectField
          label="Trạng thái yêu cầu"
          value={status}
          placeholder="Tất cả trạng thái"
          options={[
            { value: 'PENDING', label: 'Chờ xác nhận' },
            { value: 'APPROVED', label: 'Đã duyệt' },
            { value: 'REJECTED', label: 'Bị từ chối' },
          ]}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        />
        <TextField
          label="ID Khách hàng"
          type="search"
          autoComplete="off"
          placeholder="VD: 990001"
          value={customerId}
          error={invalidCustomerFilter ? 'ID khách hàng phải là số nguyên dương.' : undefined}
          onChange={(e) => {
            setCustomerId(e.target.value);
            setPage(1);
          }}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        rows={invalidCustomerFilter ? [] : topupsQuery.data || []}
        loading={!invalidCustomerFilter && topupsQuery.loading}
        error={invalidCustomerFilter ? null : topupsQuery.error}
        onRetry={topupsQuery.reload}
        meta={invalidCustomerFilter ? null : topupsQuery.meta}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        emptyTitle={
          status === 'PENDING'
            ? 'Hiện không có yêu cầu nạp tiền nào đang chờ xác nhận'
            : 'Không tìm thấy yêu cầu nạp tiền phù hợp'
        }
        emptyHint="Chọn 'Tất cả trạng thái' hoặc xóa bộ lọc ID khách hàng để tra cứu lịch sử đã xử lý."
        emptyAction={
          status !== '' || customerId !== '' ? (
            <Button
              size="sm"
              onClick={() => {
                setStatus('');
                setCustomerId('');
                setPage(1);
              }}
            >
              Xem tất cả yêu cầu
            </Button>
          ) : null
        }
      />

      {detailTarget && (
        <AdminTopupDetailModal
          requestSummary={detailTarget}
          userMap={userMap}
          employeeMap={employeeMap}
          onClose={() => setDetailTarget(null)}
          onChooseApprove={(item) => setApproveTarget(item)}
          onChooseReject={(item) => setRejectTarget(item)}
        />
      )}

      {approveTarget && (
        <ApproveTopupModal
          request={approveTarget}
          customerDisplay={getUserDisplay(userMap, approveTarget.requested_by, 'Khách hàng')}
          onClose={() => setApproveTarget(null)}
          onConflictReload={() => topupsQuery.reload()}
          onSuccess={() => {
            setApproveTarget(null);
            topupsQuery.reload();
          }}
        />
      )}

      {rejectTarget && (
        <RejectTopupModal
          request={rejectTarget}
          customerDisplay={getUserDisplay(userMap, rejectTarget.requested_by, 'Khách hàng')}
          onClose={() => setRejectTarget(null)}
          onConflictReload={() => topupsQuery.reload()}
          onSuccess={() => {
            setRejectTarget(null);
            topupsQuery.reload();
          }}
        />
      )}
    </div>
  );
}
