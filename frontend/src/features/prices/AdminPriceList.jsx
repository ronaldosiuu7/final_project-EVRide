import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  DataTable,
  FilterBar,
  SelectField,
  VehicleThumb,
} from '../../components/ui';
import useApiQuery from '../../hooks/useApiQuery';
import { useAuth } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';
import { listActiveEmployees } from '../../services/accountsApi';
import { listPrices, listVehicles } from '../../services/fleetApi';
import { buildIdMap, getUserDisplay } from '../../utils/entityDisplay';
import { formatDateTimeVN, formatVnd } from '../../utils/format';
import { isPositiveIdString } from '../../utils/validation';
import PriceCreateModal from './PriceCreateModal';

function renderPriceChange(oldVal, newVal) {
  if (oldVal === null || oldVal === undefined) {
    return <strong>{formatVnd(newVal)}</strong>;
  }
  if (String(oldVal) === String(newVal)) {
    return <span>{formatVnd(newVal)}</span>;
  }
  return (
    <span>
      <span className="muted" style={{ textDecoration: 'line-through' }}>
        {formatVnd(oldVal)}
      </span>
      {' → '}
      <strong>{formatVnd(newVal)}</strong>
    </span>
  );
}

export default function AdminPriceList() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';

  const [appliedVehicleId, setAppliedVehicleId] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState(null);

  const { data, meta, loading, error, reload } = useApiQuery(
    ({ signal }) =>
      listPrices(
        {
          vehicle_id: isPositiveIdString(appliedVehicleId) ? appliedVehicleId : undefined,
          page,
          page_size: pageSize,
        },
        { signal }
      ),
    [appliedVehicleId, page, pageSize]
  );

  const vehiclesLookupQuery = useApiQuery(
    ({ signal }) => listVehicles({ page: 1, page_size: 100 }, { signal }),
    []
  );
  const employeesQuery = useApiQuery(({ signal }) => listActiveEmployees({ signal }), []);
  const vehiclesList = vehiclesLookupQuery.data || [];
  const vehicleMap = buildIdMap(vehiclesList);
  const employeeMap = buildIdMap(employeesQuery.data || []);

  const resetFilter = () => {
    setAppliedVehicleId('');
    setPage(1);
  };

  const columns = [
    {
      key: 'vehicle_id',
      header: 'Xe máy điện',
      render: (p) => {
        const vehicleObj = vehicleMap.get(String(p.vehicle_id));
        return (
          <Link
            to={`/admin/vehicles/${p.vehicle_id}`}
            className="vehicle-cell"
            style={{ textDecoration: 'none' }}
          >
            <VehicleThumb vehicle={vehicleObj || { id: p.vehicle_id }} />
            <div className="vehicle-cell-copy">
              <span className="vehicle-cell-name">
                {vehicleObj ? vehicleObj.name : `Xe #${p.vehicle_id}`}
              </span>
              <span className="vehicle-id-sub">
                {vehicleObj ? `${vehicleObj.model} · ` : ''}#{p.vehicle_id}
              </span>
            </div>
          </Link>
        );
      },
    },
    { key: 'version_number', header: 'Phiên bản', render: (p) => <code>v{p.version_number}</code> },
    {
      key: 'first30',
      header: '30 phút đầu',
      render: (p) => renderPriceChange(p.old_first_30_minutes_price, p.new_first_30_minutes_price),
    },
    {
      key: 'extra',
      header: 'Mỗi phút thêm',
      render: (p) => renderPriceChange(p.old_extra_minute_price, p.new_extra_minute_price),
    },
    {
      key: 'deposit',
      header: 'Tiền cọc',
      render: (p) => renderPriceChange(p.old_deposit_amount, p.new_deposit_amount),
    },
    {
      key: 'changed_by',
      header: 'Người áp dụng',
      render: (p) => {
        const actor = getUserDisplay(employeeMap, p.changed_by, 'Nhân sự');
        return (
          <div>
            <div>{actor.primary}</div>
            {actor.secondary && <div className="vehicle-id-sub">{actor.secondary}</div>}
          </div>
        );
      },
    },
    { key: 'created_at', header: 'Thời điểm áp dụng', render: (p) => formatDateTimeVN(p.created_at) },
    ...(isManager
      ? [
          {
            key: 'actions',
            header: 'Thao tác',
            render: (p) => {
              const vehicleObj = vehicleMap.get(String(p.vehicle_id));
              return (
                <div className="action-group">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setEditingVehicle(
                        vehicleObj || {
                          id: String(p.vehicle_id),
                          name: `Xe #${p.vehicle_id}`,
                          model: '',
                          battery_percent: 0,
                          first_30_minutes_price: p.new_first_30_minutes_price,
                          extra_minute_price: p.new_extra_minute_price,
                          deposit_amount: p.new_deposit_amount,
                        }
                      )
                    }
                  >
                    <Icon name="dollar" size={14} />
                    <span>Đổi giá</span>
                  </Button>
                </div>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Bảng giá theo xe</h2>
          <p className="muted">
            Mặc định hiển thị mức giá hiện hành của từng xe. Chọn một xe để xem toàn bộ lịch sử thay đổi giá.
          </p>
        </div>
        {isManager && (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={15} />
            <span>Áp dụng giá mới</span>
          </Button>
        )}
      </div>

      <FilterBar onReset={resetFilter}>
        <SelectField
          label="Lọc lịch sử theo xe"
          value={appliedVehicleId}
          placeholder="Tất cả xe (giá hiện hành)"
          options={vehiclesList.map((v) => ({
            value: String(v.id),
            label: `${v.name} — ${v.model} (#${v.id})`,
          }))}
          onChange={(e) => {
            setAppliedVehicleId(e.target.value);
            setPage(1);
          }}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        rows={data || []}
        loading={loading}
        error={error}
        onRetry={reload}
        meta={meta}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        emptyTitle="Chưa có phiên bản giá nào"
        emptyHint="Thử xóa bộ lọc xe hoặc tạo xe mới."
      />

      {(createOpen || editingVehicle) && (
        <PriceCreateModal
          initialVehicle={editingVehicle}
          onClose={() => {
            setCreateOpen(false);
            setEditingVehicle(null);
          }}
          onSuccess={() => {
            setCreateOpen(false);
            setEditingVehicle(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
