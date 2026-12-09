import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
  TextareaField,
  useToast,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import useIdempotentMutation from '../../hooks/useIdempotentMutation';
import {
  approveTopupRequest,
  getTopupRequest,
  rejectTopupRequest,
} from '../../services/accountsApi';
import { getUserDisplay } from '../../utils/entityDisplay';
import { getApiErrorMessage } from '../../utils/errorMessages';
import { formatDateTimeVN, formatVnd } from '../../utils/format';
import { mapApiFieldErrors } from '../../utils/validation';

const STALE_TOPUP_CONFLICT_CODES = new Set([
  'INVALID_STATE_TRANSITION',
  'WALLET_UNAVAILABLE',
  'WALLET_LIMIT_EXCEEDED',
]);

export function ApproveTopupModal({
  request,
  customerDisplay,
  onClose,
  onSuccess,
  onConflictReload,
}) {
  const toast = useToast();
  const mutation = useIdempotentMutation(({ idempotencyKey }) =>
    approveTopupRequest(request.id, idempotencyKey)
  );

  const handleConfirm = async () => {
    try {
      const res = await mutation.execute(`topup_approve_${request.id}`, {});
      const newBalance = res.data?.wallet?.balance;
      toast.success(
        newBalance
          ? `Đã duyệt yêu cầu nạp #${request.id} (${formatVnd(request.amount)}). Số dư ví mới: ${formatVnd(newBalance)}.`
          : `Đã duyệt yêu cầu nạp #${request.id} (${formatVnd(request.amount)}).`
      );
      onSuccess(res.data);
    } catch (err) {
      if (err?.status === 409 && STALE_TOPUP_CONFLICT_CODES.has(err?.code)) {
        onConflictReload?.();
      }
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={`Duyệt yêu cầu nạp tiền #${request.id}`}
      onClose={onClose}
      closeDisabled={mutation.loading}
      footer={
        <>
          <Button onClick={onClose} disabled={mutation.loading}>
            Hủy
          </Button>
          <Button variant="primary" loading={mutation.loading} onClick={handleConfirm}>
            Xác nhận duyệt nạp
          </Button>
        </>
      }
    >
      <div className="stack-md">
        <div className="alert alert-info">
          Thao tác xác nhận cộng <strong>tiền mô phỏng</strong> vào ví khách hàng trên hệ thống EVRide (không phải giao dịch thanh toán ngân hàng thực tế).
        </div>

        <dl className="detail-grid">
          <div className="detail-item">
            <dt>Khách hàng</dt>
            <dd>
              <strong>{customerDisplay.primary}</strong>
              {customerDisplay.secondary && <div className="muted">{customerDisplay.secondary}</div>}
            </dd>
          </div>
          <div className="detail-item">
            <dt>Ví đích</dt>
            <dd>#{request.wallet_id}</dd>
          </div>
          <div className="detail-item">
            <dt>Số tiền duyệt cộng ví</dt>
            <dd>
              <strong>{formatVnd(request.amount)}</strong>
            </dd>
          </div>
          <div className="detail-item">
            <dt>Chế độ</dt>
            <dd>Tiền mô phỏng</dd>
          </div>
        </dl>

        {mutation.error && (
          <div className="alert alert-danger" role="alert">
            {getApiErrorMessage(mutation.error)}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function RejectTopupModal({
  request,
  customerDisplay,
  onClose,
  onSuccess,
  onConflictReload,
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState('');

  const mutation = useIdempotentMutation(({ payload, idempotencyKey }) =>
    rejectTopupRequest(request.id, payload, idempotencyKey)
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setFieldError('Vui lòng nhập lý do từ chối yêu cầu nạp tiền.');
      return;
    }
    if (trimmed.length > 2000) {
      setFieldError('Lý do từ chối tối đa 2.000 ký tự.');
      return;
    }

    setFieldError('');
    try {
      const res = await mutation.execute(`topup_reject_${request.id}`, { reason: trimmed });
      toast.success(`Đã từ chối yêu cầu nạp tiền #${request.id}.`);
      onSuccess(res.data);
    } catch (err) {
      const apiFields = mapApiFieldErrors(err);
      if (apiFields.reason) {
        setFieldError(apiFields.reason);
      }
      if (err?.status === 409 && STALE_TOPUP_CONFLICT_CODES.has(err?.code)) {
        onConflictReload?.();
      }
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={`Từ chối yêu cầu nạp tiền #${request.id}`}
      onClose={onClose}
      closeDisabled={mutation.loading}
      footer={
        <>
          <Button onClick={onClose} disabled={mutation.loading}>
            Hủy
          </Button>
          <Button
            type="submit"
            form="reject-topup-form"
            variant="danger"
            disabled={!reason.trim()}
            loading={mutation.loading}
          >
            Xác nhận từ chối
          </Button>
        </>
      }
    >
      <form id="reject-topup-form" onSubmit={handleSubmit} className="stack-md">
        <div className="alert alert-info">
          Khi từ chối, số dư ví khách hàng không thay đổi và khách hàng sẽ nhìn thấy lý do từ chối này trong lịch sử yêu cầu nạp.
        </div>

        <p className="muted">
          Khách hàng: <strong>{customerDisplay.primary}</strong> · Số tiền yêu cầu:{' '}
          <strong>{formatVnd(request.amount)}</strong>
        </p>

        <TextareaField
          label="Lý do từ chối (bắt buộc)"
          required
          rows={3}
          maxLength={2000}
          placeholder="Ví dụ: Yêu cầu nạp trùng lặp hoặc chưa đúng quy định mô phỏng..."
          value={reason}
          error={fieldError}
          onChange={(e) => {
            setReason(e.target.value);
            if (fieldError) setFieldError('');
          }}
        />

        {mutation.error && (
          <div className="alert alert-danger" role="alert">
            {getApiErrorMessage(mutation.error)}
          </div>
        )}
      </form>
    </Modal>
  );
}

export function AdminTopupDetailModal({
  requestSummary,
  userMap,
  employeeMap,
  onClose,
  onChooseApprove,
  onChooseReject,
}) {
  const requestId = requestSummary?.id ? String(requestSummary.id) : '';
  const detailQuery = useApiQuery(
    ({ signal }) => getTopupRequest(requestId, { signal }),
    [requestId],
    { enabled: Boolean(requestId) }
  );

  const item = detailQuery.data || requestSummary;
  const customer = item ? getUserDisplay(userMap, item.requested_by, 'Khách hàng') : null;
  const reviewer =
    item?.reviewed_by
      ? getUserDisplay(employeeMap, item.reviewed_by, 'Nhân sự')
      : null;

  return (
    <Modal
      open
      size="md"
      title={`Chi tiết yêu cầu nạp tiền #${requestId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Đóng</Button>
          {item?.status === 'PENDING' && (
            <>
              <Button
                variant="danger"
                onClick={() => {
                  onClose();
                  onChooseReject?.(item);
                }}
              >
                Từ chối
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  onChooseApprove?.(item);
                }}
              >
                Duyệt nạp tiền
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="stack-md">
        {detailQuery.loading && !detailQuery.data && (
          <LoadingState message="Đang tải chi tiết yêu cầu nạp..." />
        )}
        {!detailQuery.loading && detailQuery.error && (
          <ErrorState error={detailQuery.error} onRetry={detailQuery.reload} />
        )}

        {!detailQuery.error && item && (
          <>
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <span className="muted">Số tiền yêu cầu nạp (Tiền mô phỏng)</span>
                <h3 style={{ marginTop: 4 }}>{formatVnd(item.amount)}</h3>
              </div>
              <StatusBadge domain="topupStatus" value={item.status} />
            </div>

            <dl className="detail-grid">
              <div className="detail-item">
                <dt>Mã yêu cầu / Mã ví</dt>
                <dd>
                  #{item.id} · Ví #{item.wallet_id}
                </dd>
              </div>
              <div className="detail-item">
                <dt>Khách hàng gửi yêu cầu</dt>
                <dd>
                  <Link to={`/admin/users/${item.requested_by}`}>{customer.primary}</Link>
                  {customer.secondary && <div className="muted">{customer.secondary}</div>}
                </dd>
              </div>
              <div className="detail-item">
                <dt>Thời điểm gửi</dt>
                <dd>{formatDateTimeVN(item.created_at, { withSeconds: true })}</dd>
              </div>
              <div className="detail-item">
                <dt>Thời điểm xử lý</dt>
                <dd>
                  {item.reviewed_at
                    ? formatDateTimeVN(item.reviewed_at, { withSeconds: true })
                    : 'Đang chờ xác nhận'}
                </dd>
              </div>
              <div className="detail-item">
                <dt>Nhân sự xử lý</dt>
                <dd>
                  {reviewer ? (
                    <>
                      {reviewer.primary}
                      {reviewer.secondary ? ` (${reviewer.secondary})` : ''}
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="detail-item">
                <dt>Bút toán giao dịch ví</dt>
                <dd>{item.wallet_transaction_id ? `#${item.wallet_transaction_id}` : '—'}</dd>
              </div>
            </dl>

            {item.status === 'REJECTED' && (
              <div className="alert alert-danger stack-xs">
                <strong>Lý do từ chối:</strong>
                <div>{item.rejection_reason || '—'}</div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
