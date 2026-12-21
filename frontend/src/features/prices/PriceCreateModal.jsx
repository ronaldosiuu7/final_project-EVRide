import React, { useMemo, useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Modal,
  TextField,
  VehiclePicker,
  VehiclePreviewCard,
  useToast,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import useIdempotentMutation from '../../hooks/useIdempotentMutation';
import { listVehicles, createPriceVersion } from '../../services/fleetApi';
import { getApiErrorMessage } from '../../utils/errorMessages';
import { formatVnd } from '../../utils/format';
import { isPositiveIdString, mapApiFieldErrors, normalizeMoneyString } from '../../utils/validation';

function cleanMoneyInput(value, fallback = '') {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value).replace(/\.00$/, '');
}

export default function PriceCreateModal({ initialVehicle = null, onClose, onSuccess }) {
  const toast = useToast();
  const [selectedVehicle, setSelectedVehicle] = useState(initialVehicle);
  const [form, setForm] = useState({
    vehicle_id: initialVehicle?.id || '',
    first_30_minutes_price: cleanMoneyInput(initialVehicle?.first_30_minutes_price, '10000'),
    extra_minute_price: cleanMoneyInput(initialVehicle?.extra_minute_price, '350'),
    deposit_amount: cleanMoneyInput(initialVehicle?.deposit_amount, '100000'),
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  const vehiclesQuery = useApiQuery(
    ({ signal }) => listVehicles({ page: 1, page_size: 100 }, { signal }),
    [],
    { enabled: !initialVehicle }
  );

  const vehicles = useMemo(
    () => (initialVehicle ? [initialVehicle] : vehiclesQuery.data || []),
    [initialVehicle, vehiclesQuery.data]
  );

  const activeVehicle = useMemo(() => {
    if (selectedVehicle && String(selectedVehicle.id) === String(form.vehicle_id)) {
      return selectedVehicle;
    }
    return vehicles.find((v) => String(v.id) === String(form.vehicle_id)) || null;
  }, [selectedVehicle, vehicles, form.vehicle_id]);

  const mutation = useIdempotentMutation(({ payload, idempotencyKey }) =>
    createPriceVersion(payload, idempotencyKey)
  );

  const handleSelectVehicle = (nextId, vehicleObj) => {
    setSelectedVehicle(vehicleObj || null);
    setFieldErrors((prev) => ({ ...prev, vehicle_id: undefined }));
    setForm((prev) => ({
      ...prev,
      vehicle_id: nextId,
      first_30_minutes_price: cleanMoneyInput(vehicleObj?.first_30_minutes_price, prev.first_30_minutes_price),
      extra_minute_price: cleanMoneyInput(vehicleObj?.extra_minute_price, prev.extra_minute_price),
      deposit_amount: cleanMoneyInput(vehicleObj?.deposit_amount, prev.deposit_amount),
    }));
  };

  const validateAndBuild = () => {
    const errors = {};
    if (!isPositiveIdString(form.vehicle_id)) {
      errors.vehicle_id = 'Vui lòng chọn một xe máy điện.';
    }
    const first30 = normalizeMoneyString(form.first_30_minutes_price);
    const extra = normalizeMoneyString(form.extra_minute_price);
    const deposit = normalizeMoneyString(form.deposit_amount);
    if (!first30) errors.first_30_minutes_price = 'Giá 30 phút đầu không hợp lệ.';
    if (!extra) errors.extra_minute_price = 'Giá mỗi phút thêm không hợp lệ.';
    if (!deposit) errors.deposit_amount = 'Tiền cọc không hợp lệ.';

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return null;
    }
    setFieldErrors({});
    return {
      vehicle_id: String(form.vehicle_id).trim(),
      first_30_minutes_price: first30,
      extra_minute_price: extra,
      deposit_amount: deposit,
    };
  };

  const handleConfirm = async () => {
    setConfirmOpen(false);
    const payload = validateAndBuild();
    if (!payload) return;
    try {
      const res = await mutation.execute(`price_create_${payload.vehicle_id}`, payload);
      const label = activeVehicle ? `${activeVehicle.name} (#${payload.vehicle_id})` : `xe #${payload.vehicle_id}`;
      toast.success(`Đã áp dụng phiên bản giá v${res.data.version_number} cho ${label}.`);
      onSuccess(res.data);
    } catch (err) {
      setFieldErrors(mapApiFieldErrors(err));
    }
  };

  const previewSummary = activeVehicle
    ? `${activeVehicle.name} (${activeVehicle.model})`
    : `xe #${form.vehicle_id}`;

  return (
    <>
      <Modal
        open
        size="md"
        title="Áp dụng bảng giá / tiền cọc mới"
        onClose={onClose}
        closeDisabled={mutation.loading}
        footer={
          <>
            <Button onClick={onClose} disabled={mutation.loading}>
              Hủy
            </Button>
            <Button
              variant="primary"
              loading={mutation.loading}
              onClick={() => {
                if (validateAndBuild()) setConfirmOpen(true);
              }}
            >
              Áp dụng giá mới
            </Button>
          </>
        }
      >
        <div className="stack-md">
          <div className="alert alert-info">
            Giá mới chỉ áp dụng cho lượt giữ/thuê tạo sau thời điểm cập nhật; không sửa lịch sử giá của các chuyến cũ.
          </div>

          {initialVehicle ? (
            <VehiclePreviewCard
              vehicle={initialVehicle}
              subtitle={`Pin ${initialVehicle.battery_percent}%`}
              extra={`Hiện hành: ${formatVnd(initialVehicle.first_30_minutes_price)} / 30p · +${formatVnd(initialVehicle.extra_minute_price)}/p · Cọc ${formatVnd(initialVehicle.deposit_amount)}`}
            />
          ) : (
            <VehiclePicker
              label="Chọn xe máy điện"
              required
              vehicles={vehicles}
              value={form.vehicle_id}
              error={fieldErrors.vehicle_id}
              hint={
                vehiclesQuery.loading
                  ? 'Đang tải danh sách xe...'
                  : 'Tìm theo tên xe, dòng xe hoặc mã xe để xem ảnh và giá hiện hành.'
              }
              onChange={handleSelectVehicle}
            />
          )}

          <div className="grid-2">
            <TextField
              label="Giá 30 phút đầu (VND)"
              required
              inputMode="numeric"
              value={form.first_30_minutes_price}
              error={fieldErrors.first_30_minutes_price}
              onChange={(e) => setForm((f) => ({ ...f, first_30_minutes_price: e.target.value }))}
            />
            <TextField
              label="Giá mỗi phút thêm (VND)"
              required
              inputMode="numeric"
              value={form.extra_minute_price}
              error={fieldErrors.extra_minute_price}
              onChange={(e) => setForm((f) => ({ ...f, extra_minute_price: e.target.value }))}
            />
          </div>

          <TextField
            label="Tiền cọc (VND)"
            required
            inputMode="numeric"
            value={form.deposit_amount}
            error={fieldErrors.deposit_amount}
            onChange={(e) => setForm((f) => ({ ...f, deposit_amount: e.target.value }))}
          />

          {mutation.error && (
            <div className="alert alert-danger" role="alert">
              {getApiErrorMessage(mutation.error)}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        title="Xác nhận áp dụng bảng giá mới"
        message={`Cập nhật giá cho ${previewSummary}: ${formatVnd(form.first_30_minutes_price)} / 30p, +${formatVnd(form.extra_minute_price)}/p, cọc ${formatVnd(form.deposit_amount)}? Phiên bản giá cũ vẫn được giữ trong lịch sử.`}
        confirmLabel="Xác nhận áp dụng"
        variant="primary"
        loading={mutation.loading}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirm}
      />
    </>
  );
}
