import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  PrivateImage,
  SelectField,
  StatusBadge,
  TextField,
  useToast,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import { captureIdentity, isSameIdentity } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import {
  getDocumentSensitive,
  listUserDocuments,
  verifyDocument,
} from '../../services/accountsApi';
import { getApiErrorMessage } from '../../utils/errorMessages';
import { formatDateTimeVN, formatDateVN } from '../../utils/format';
import { getStatusMeta } from '../../utils/statusConfig';
import { isPositiveIdString } from '../../utils/validation';

const SESSION_CHANGED_MSG = 'Phiên đăng nhập đã thay đổi. Vui lòng thử lại.';

const QUEUE_STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Chờ duyệt' },
  { value: 'VERIFIED', label: 'Đã xác minh' },
  { value: 'REJECTED', label: 'Đã từ chối' },
];

const QUEUE_DOC_TYPE_OPTIONS = [
  { value: '', label: 'Tất cả loại giấy tờ' },
  { value: 'CCCD', label: 'CCCD' },
  { value: 'PASSPORT', label: 'Hộ chiếu' },
  { value: 'DRIVER_LICENSE', label: 'GPLX' },
];

function maskDocumentNumber(value) {
  const raw = String(value || '');
  if (raw.length <= 4) return '****';
  return `${'*'.repeat(raw.length - 4)}${raw.slice(-4)}`;
}

function getTodayVietnamIsoDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function isAtLeast16YearsOld(birthDateIso, todayIso) {
  const matchBirth = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthDateIso || ''));
  const matchToday = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(todayIso || ''));
  if (!matchBirth || !matchToday) return false;
  const bYear = Number(matchBirth[1]);
  const bMonth = Number(matchBirth[2]);
  const bDay = Number(matchBirth[3]);
  const tYear = Number(matchToday[1]);
  const tMonth = Number(matchToday[2]);
  const tDay = Number(matchToday[3]);

  let age = tYear - bYear;
  if (tMonth < bMonth || (tMonth === bMonth && tDay < bDay)) {
    age -= 1;
  }
  return age >= 16;
}

export default function AdminDocumentVerifyPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQueryDocId = (searchParams.get('doc_id') || '').trim();
  const { user } = useAuth();

  const [queueStatus, setQueueStatus] = useState('PENDING');
  const [queueDocType, setQueueDocType] = useState('');
  const [queuePage, setQueuePage] = useState(1);
  const [queuePageSize, setQueuePageSize] = useState(20);

  const [docIdInput, setDocIdInput] = useState(initialQueryDocId);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState(null);
  const [sensitiveDoc, setSensitiveDoc] = useState(null);
  const [showFullDocNumber, setShowFullDocNumber] = useState(false);
  const [verifiedDoc, setVerifiedDoc] = useState(null);
  const [alreadyFinalizedNotice, setAlreadyFinalizedNotice] = useState('');

  const [decision, setDecision] = useState('VERIFIED');
  const [verifiedBirthDate, setVerifiedBirthDate] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const lookupSeqRef = useRef(0);
  const autoLoadedDocIdRef = useRef('');

  const queueQuery = useApiQuery(
    ({ signal }) =>
      listUserDocuments(
        {
          status: queueStatus,
          document_type: queueDocType || undefined,
          page: queuePage,
          page_size: queuePageSize,
        },
        { signal }
      ),
    [queueStatus, queueDocType, queuePage, queuePageSize]
  );

  const resetVerifyForm = () => {
    setShowFullDocNumber(false);
    setDecision('VERIFIED');
    setVerifiedBirthDate('');
    setExpiresOn('');
    setFormError('');
    setConfirmOpen(false);
    setAlreadyFinalizedNotice('');
  };

  const performLookupById = async (rawId) => {
    const identity = captureIdentity();
    const id = String(rawId || '').trim();
    const seq = lookupSeqRef.current + 1;
    lookupSeqRef.current = seq;
    setSensitiveDoc(null);
    setVerifiedDoc(null);
    resetVerifyForm();

    if (!isPositiveIdString(id)) {
      setLookupLoading(false);
      setLookupError({ code: 'VALIDATION_ERROR', message: 'ID giấy tờ phải là số nguyên dương.' });
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      const res = await getDocumentSensitive(id);
      if (lookupSeqRef.current !== seq) return;
      if (!isSameIdentity(identity)) { setLookupError({ code: 'SESSION_CHANGED', message: SESSION_CHANGED_MSG }); return; }
      setSensitiveDoc(res.data);
    } catch (err) {
      if (lookupSeqRef.current !== seq) return;
      if (!isSameIdentity(identity)) { setLookupError({ code: 'SESSION_CHANGED', message: SESSION_CHANGED_MSG }); return; }
      setLookupError(err);
    } finally {
      if (lookupSeqRef.current === seq) {
        setLookupLoading(false);
      }
    }
  };

  useEffect(() => {
    const queryDocId = (searchParams.get('doc_id') || '').trim();
    if (queryDocId && queryDocId !== autoLoadedDocIdRef.current) {
      autoLoadedDocIdRef.current = queryDocId;
      setDocIdInput(queryDocId);
      performLookupById(queryDocId);
    }
  }, [searchParams]);

  const handleLookup = async (targetId) => {
    const hasTarget = typeof targetId === 'string' || typeof targetId === 'number';
    const id = (hasTarget ? String(targetId) : docIdInput).trim();
    if (hasTarget) setDocIdInput(id);
    autoLoadedDocIdRef.current = id;
    if (isPositiveIdString(id)) {
      setSearchParams({ doc_id: id }, { replace: true });
    }
    await performLookupById(id);
  };

  const validateVerifyForm = () => {
    if (!sensitiveDoc) return null;
    const todayVn = getTodayVietnamIsoDate();

    if (decision === 'VERIFIED') {
      if (sensitiveDoc.document_type === 'CCCD' && (!verifiedBirthDate || !expiresOn)) {
        setFormError('Khi xác minh CCCD hợp lệ, bắt buộc nhập đầy đủ ngày sinh và ngày hết hạn.');
        return null;
      }
      if (verifiedBirthDate) {
        if (verifiedBirthDate > todayVn || !isAtLeast16YearsOld(verifiedBirthDate, todayVn)) {
          setFormError('Khách hàng chưa đủ 16 tuổi tính đến ngày hôm nay (theo múi giờ Việt Nam).');
          return null;
        }
      }
      if (expiresOn && expiresOn < todayVn) {
        setFormError('Giấy tờ đã hết hạn sử dụng. Vui lòng chọn "Từ chối hồ sơ" hoặc kiểm tra lại ngày hết hạn.');
        return null;
      }
    }

    setFormError('');
    const payload = { verified_status: decision };
    if (decision === 'VERIFIED') {
      if (verifiedBirthDate) payload.verified_birth_date = verifiedBirthDate;
      if (expiresOn) payload.expires_on = expiresOn;
    }
    return payload;
  };

  const executeVerify = async () => {
    const identity = captureIdentity();
    setConfirmOpen(false);
    const payload = validateVerifyForm();
    if (!payload || !sensitiveDoc) return;
    setSubmitting(true);
    setFormError('');
    try {
      const res = await verifyDocument(sensitiveDoc.id, payload);
      if (!isSameIdentity(identity)) { setFormError(SESSION_CHANGED_MSG); return; }
      setVerifiedDoc(res.data);
      resetVerifyForm();
      queueQuery.reload();
      toast.success(
        `Đã cập nhật kết quả xác minh cho hồ sơ giấy tờ #${sensitiveDoc.id} (${
          res.data.verified_status === 'VERIFIED' ? 'Đã xác minh' : 'Đã từ chối'
        }).`
      );
    } catch (err) {
      if (!isSameIdentity(identity)) { setFormError(SESSION_CHANGED_MSG); return; }
      if (err?.status === 409 && err?.code === 'INVALID_STATE_TRANSITION') {
        setAlreadyFinalizedNotice(
          'Hồ sơ giấy tờ này đã hoàn tất thẩm định trước đó nên không thể duyệt hoặc từ chối lại.'
        );
        toast.info('Hồ sơ giấy tờ này đã được thẩm định trước đó.');
      } else {
        setFormError(getApiErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const queueColumns = [
    {
      key: 'id',
      header: 'ID',
      render: (d) => <strong>#{d.id}</strong>,
    },
    {
      key: 'customer',
      header: 'Khách hàng',
      render: (d) => (
        <div>
          <strong>{d.customer_name || `Người dùng #${d.user_id}`}</strong>
          <div className="muted">{d.customer_email || `ID #${d.user_id}`}</div>
        </div>
      ),
    },
    {
      key: 'document_type',
      header: 'Loại giấy tờ',
      render: (d) => <StatusBadge domain="documentType" value={d.document_type} />,
    },
    {
      key: 'document_number_masked',
      header: 'Số giấy tờ',
      render: (d) => <span>{d.document_number_masked || '—'}</span>,
    },
    {
      key: 'created_at',
      header: 'Ngày gửi',
      render: (d) => formatDateTimeVN(d.created_at),
    },
    {
      key: 'verified_status',
      header: 'Trạng thái',
      render: (d) => <StatusBadge domain="documentStatus" value={d.verified_status} />,
    },
    {
      key: 'actions',
      header: 'Thao tác',
      align: 'right',
      render: (d) => {
        const isSelf = user?.id != null && String(d.user_id) === String(user.id);
        return (
          <Button
            size="sm"
            variant="primary"
            disabled={isSelf}
            title={isSelf ? 'Không được tự duyệt hồ sơ của chính mình' : undefined}
            onClick={() => handleLookup(d.id)}
          >
            {d.verified_status === 'PENDING' ? 'Thẩm định' : 'Xem hồ sơ'}
          </Button>
        );
      },
    },
  ];

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h2>Xác minh giấy tờ định danh</h2>
          <p className="muted">
            Chọn hồ sơ từ hàng đợi chờ duyệt hoặc tra cứu theo mã hồ sơ để đối chiếu ảnh chụp và phê duyệt điều kiện thuê xe.
          </p>
        </div>
      </div>

      <div className="card stack-md">
        <div className="card-header">
          <div>
            <h3>Hồ sơ chờ duyệt</h3>
            <p className="muted">Danh sách ưu tiên theo thứ tự gửi trước duyệt trước.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => queueQuery.reload()}>
            Làm mới
          </Button>
        </div>

        <FilterBar
          onReset={() => {
            setQueueStatus('PENDING');
            setQueueDocType('');
            setQueuePage(1);
          }}
        >
          <SelectField
            label="Trạng thái"
            value={queueStatus}
            options={QUEUE_STATUS_OPTIONS}
            onChange={(e) => {
              setQueueStatus(e.target.value);
              setQueuePage(1);
            }}
          />
          <SelectField
            label="Loại giấy tờ"
            value={queueDocType}
            options={QUEUE_DOC_TYPE_OPTIONS}
            onChange={(e) => {
              setQueueDocType(e.target.value);
              setQueuePage(1);
            }}
          />
        </FilterBar>

        <DataTable
          columns={queueColumns}
          rows={queueQuery.data || []}
          loading={queueQuery.loading}
          error={queueQuery.error}
          onRetry={queueQuery.reload}
          meta={queueQuery.meta}
          onPageChange={setQueuePage}
          onPageSizeChange={(size) => {
            setQueuePageSize(size);
            setQueuePage(1);
          }}
          emptyTitle="Không có hồ sơ nào trong hàng đợi"
          emptyHint="Các hồ sơ mới khách hàng gửi lên sẽ xuất hiện tại đây."
        />
      </div>

      <div className="alert alert-info">
        <strong>Tra cứu trực tiếp:</strong> Hoặc nhập <strong>mã giấy tờ</strong> khách hàng đã nộp (hoặc mở qua liên kết <code>?doc_id=...</code>) để tải thông tin và ảnh mặt trước/mặt sau qua kênh bảo mật. Hệ thống không cho phép nhân viên tự duyệt hồ sơ của chính mình.
      </div>

      <FilterBar
        onSubmit={() => handleLookup()}
        onReset={() => {
          lookupSeqRef.current += 1;
          autoLoadedDocIdRef.current = '';
          setSearchParams({}, { replace: true });
          setLookupLoading(false);
          setDocIdInput('');
          setSensitiveDoc(null);
          setVerifiedDoc(null);
          setLookupError(null);
          resetVerifyForm();
        }}
      >
        <TextField
          label="ID giấy tờ cần kiểm tra"
          type="search"
          autoComplete="off"
          required
          placeholder="Nhập ID giấy tờ (VD: 1, 2...)"
          value={docIdInput}
          onChange={(e) => setDocIdInput(e.target.value)}
        />
      </FilterBar>

      {lookupLoading && <LoadingState message="Đang tải thông tin nhạy cảm & ảnh giấy tờ..." />}
      {!lookupLoading && lookupError && <ErrorState error={lookupError} onRetry={() => handleLookup()} />}

      {!lookupLoading && sensitiveDoc && (
        <div className="stack-lg">
          <div className="card stack-md">
            <div className="card-header">
              <h3>Hồ sơ giấy tờ #{sensitiveDoc.id}</h3>
              <StatusBadge domain="documentType" value={sensitiveDoc.document_type} />
            </div>

            <dl className="detail-grid">
              <div className="detail-item">
                <dt>Loại giấy tờ</dt>
                <dd>{getStatusMeta('documentType', sensitiveDoc.document_type).label}</dd>
              </div>
              <div className="detail-item">
                <dt>Số giấy tờ (Che mặc định)</dt>
                <dd className="row-wrap">
                  <strong>
                    {showFullDocNumber
                      ? sensitiveDoc.document_number
                      : maskDocumentNumber(sensitiveDoc.document_number)}
                  </strong>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowFullDocNumber((prev) => !prev)}
                  >
                    {showFullDocNumber ? 'Ẩn số' : 'Hiện số đầy đủ'}
                  </Button>
                </dd>
              </div>
            </dl>

            <div className="grid-2">
              <PrivateImage
                fileIdOrUrl={sensitiveDoc.front_download_url}
                label="Ảnh mặt trước"
                alt={`Mat truoc giay to ${sensitiveDoc.id}`}
              />
              <PrivateImage
                fileIdOrUrl={sensitiveDoc.back_download_url}
                label="Ảnh mặt sau"
                alt={`Mat sau giay to ${sensitiveDoc.id}`}
              />
            </div>
          </div>

          {verifiedDoc ? (
            <div className="card stack-md">
              <div className="card-header">
                <h3>Kết quả xác minh đã lưu</h3>
                <StatusBadge domain="documentStatus" value={verifiedDoc.verified_status} />
              </div>
              <dl className="detail-grid">
                <div className="detail-item">
                  <dt>Số giấy tờ hiển thị ẩn</dt>
                  <dd>{verifiedDoc.document_number_masked}</dd>
                </div>
                <div className="detail-item">
                  <dt>Ngày sinh đã xác minh</dt>
                  <dd>{formatDateVN(verifiedDoc.verified_birth_date)}</dd>
                </div>
                <div className="detail-item">
                  <dt>Ngày hết hạn</dt>
                  <dd>{formatDateVN(verifiedDoc.expires_on)}</dd>
                </div>
                <div className="detail-item">
                  <dt>Người duyệt / Thời điểm</dt>
                  <dd>
                    Nhân sự #{verifiedDoc.verified_by} · {formatDateTimeVN(verifiedDoc.verified_at)}
                  </dd>
                </div>
              </dl>
            </div>
          ) : alreadyFinalizedNotice ? (
            <div className="card stack-md">
              <div className="card-header">
                <h3>Hồ sơ đã hoàn tất thẩm định</h3>
                <StatusBadge label="Đã khóa chỉnh sửa" tone="neutral" />
              </div>
              <div className="alert alert-info" role="status">
                {alreadyFinalizedNotice}
              </div>
            </div>
          ) : (
            <div className="card stack-md">
              <h3>Thẩm định giấy tờ</h3>
              <div className="grid-2">
                <SelectField
                  label="Quyết định thẩm định"
                  value={decision}
                  options={[
                    { value: 'VERIFIED', label: 'Xác minh hợp lệ' },
                    { value: 'REJECTED', label: 'Từ chối hồ sơ' },
                  ]}
                  onChange={(e) => setDecision(e.target.value)}
                />
                {decision === 'VERIFIED' && (
                  <>
                    <TextField
                      label="Ngày sinh xác minh trên giấy tờ"
                      type="date"
                      autoComplete="off"
                      required={sensitiveDoc.document_type === 'CCCD'}
                      value={verifiedBirthDate}
                      hint="Khách phải đủ 16 tuổi tại ngày giữ và ngày nhận xe (CCCD bắt buộc)"
                      onChange={(e) => setVerifiedBirthDate(e.target.value)}
                    />
                    <TextField
                      label="Ngày hết hạn giấy tờ"
                      type="date"
                      autoComplete="off"
                      required={sensitiveDoc.document_type === 'CCCD'}
                      value={expiresOn}
                      onChange={(e) => setExpiresOn(e.target.value)}
                    />
                  </>
                )}
              </div>

              {formError && (
                <div className="alert alert-danger" role="alert">
                  {formError}
                </div>
              )}

              <div className="row-wrap">
                <Button
                  variant={decision === 'VERIFIED' ? 'primary' : 'danger'}
                  loading={submitting}
                  onClick={() => {
                    if (validateVerifyForm()) setConfirmOpen(true);
                  }}
                >
                  {decision === 'VERIFIED' ? 'Xác nhận duyệt hồ sơ' : 'Từ chối hồ sơ giấy tờ'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Xác nhận kết quả thẩm định giấy tờ"
        message={`Lưu kết quả ${decision === 'VERIFIED' ? 'Đã xác minh' : 'Từ chối'} cho hồ sơ giấy tờ #${sensitiveDoc?.id}? Chỉ hồ sơ đang chờ duyệt mới có thể thẩm định.`}
        confirmLabel="Xác nhận"
        variant={decision === 'VERIFIED' ? 'primary' : 'danger'}
        loading={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={executeVerify}
      />
    </div>
  );
}
