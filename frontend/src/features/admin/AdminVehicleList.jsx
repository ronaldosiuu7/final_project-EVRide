import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  FilterBar,
  RowActionMenu,
  SelectField,
  StatusBadge,
  TextField,
  VehicleThumb,
} from '../../components/ui';
import { useAuth } from '../../lib/auth.jsx';
import { useDebouncedValue } from '../../lib/hooks.js';
import { Icon } from '../../lib/icons.jsx';
import { useAsync } from '../../lib/useAsync.js';
import { listAdminStations, listVehicles } from '../../services/fleetApi';
import { formatVnd } from '../../utils/format';
import { STATUS_CONFIG } from '../../utils/statusConfig';
import { isPositiveIdString } from '../../utils/validation';
import PriceCreateModal from '../prices/PriceCreateModal';
import VehicleBatteryModal from './VehicleBatteryModal';
import VehicleFormModal from './VehicleFormModal';
import VehicleMoveModal from './VehicleMoveModal';
import VehicleStatusModal from './VehicleStatusModal';

const VEHICLE_STATUS_OPTIONS = Object.keys(STATUS_CONFIG.vehicleStatus).map((key) => ({
  value: key,
  label: STATUS_CONFIG.vehicleStatus[key].label,
}));

export default function AdminVehicleList() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';

  const [stationId, setStationId] = useState(searchParams.get('station_id') || '');
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedQuery = useDebouncedValue(searchQuery, 300);
  const [model, setModel] = useState('');
  const debouncedModel = useDebouncedValue(model, 300);
  const [nameSearch, setNameSearch] = useState('');
  const [lookupId, setLookupId] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [creating, setCreating] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState(null);
  const [batteryVehicle, setBatteryVehicle] = useState(null);
  const [movingVehicle, setMovingVehicle] = useState(null);
  const [statusVehicle, setStatusVehicle] = useState(null);
  const [pricingVehicle, setPricingVehicle] = useState(null);

  const stationsQuery = useAsync(
    ({ signal }) => listAdminStations({ page: 1, page_size: 100 }, { signal }),
    []
  );
  const vehiclesQuery = useAsync(
    ({ signal }) =>
      listVehicles(
        {
          station_id: stationId || undefined,
          status: status || undefined,
          q: debouncedQuery.trim() || undefined,
          model: debouncedModel.trim() || undefined,
          page,
          page_size: pageSize,
        },
        { signal }
      ),
    [stationId, status, debouncedQuery, debouncedModel, page, pageSize]
  );

  const stations = stationsQuery.data || [];
  const stationMap = new Map(stations.map((s) => [s.id, s]));
  const loadedVehicles = vehiclesQuery.data || [];
  const normalizedNameSearch = nameSearch.trim().toLowerCase();
  const visibleVehicles = normalizedNameSearch
    ? loadedVehicles.filter((v) =>
        `${v.name || ''} ${v.model || ''}`.toLowerCase().includes(normalizedNameSearch)
      )
    : loadedVehicles;

  const reloadAll = () => {
    vehiclesQuery.reload();
    stationsQuery.reload();
  };

  const resetFilters = () => {
    setStationId('');
    setStatus('');
    setSearchQuery('');
    setModel('');
    setNameSearch('');
    setPage(1);
  };

  const handleQuickLookup = (event) => {
    event.preventDefault();
    if (isPositiveIdString(lookupId)) {
      navigate(`/admin/vehicles/${lookupId.trim()}`);
    }
  };

  const columns = [
    {
      key: 'vehicle',
      header: 'Xe máy điện',
      render: (v) => (
        <Link to={`/admin/vehicles/${v.id}`} className="vehicle-cell" style={{ textDecoration: 'none' }}>
          <VehicleThumb vehicle={v} />
          <div className="vehicle-cell-copy">
            <span className="vehicle-cell-name" title={v.name}>
              {v.name}
            </span>
            <span className="vehicle-id-sub">
              {v.model} · #{v.id}
            </span>
          </div>
        </Link>
      ),
    },
    {
      key: 'battery_percent',
      header: 'Pin',
      render: (v) => (
        <div>
          <span className={v.battery_percent < 30 ? 'battery-low' : ''}>
            {v.battery_percent}%
          </span>
          {v.battery_percent < 30 && <div className="vehicle-id-sub">&lt; 30% (chặn thuê)</div>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (v) => <StatusBadge domain="vehicleStatus" value={v.status} />,
    },
    {
      key: 'station',
      header: 'Trạm hiện tại',
      render: (v) => {
        if (!v.current_station_id) return <span className="muted">Không ở trạm</span>;
        const st = stationMap.get(v.current_station_id);
        return (
          <span>
            {st ? st.name : `Trạm #${v.current_station_id}`}
          </span>
        );
      },
    },
    {
      key: 'pricing',
      header: 'Giá thuê',
      render: (v) => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div><strong>{formatVnd(v.first_30_minutes_price)}</strong> <span className="vehicle-id-sub">/ 30p</span></div>
          <div className="vehicle-id-sub">
            +{formatVnd(v.extra_minute_price)}/p · Cọc {formatVnd(v.deposit_amount)}
          </div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Thao tác',
      render: (v) => {
        const atStation = v.current_station_id !== null;
        const canMove = atStation && ['AVAILABLE', 'MAINTENANCE'].includes(v.status);
        const canMaintenance = atStation && v.status === 'AVAILABLE';
        const canReopen = isManager && atStation && v.status === 'MAINTENANCE';
        const canBattery = !['STOLEN', 'SUSPECTED_STOLEN'].includes(v.status);

        const menuItems = [
          isManager && {
            key: 'edit',
            label: 'Sửa tên / dòng xe',
            icon: 'edit',
            onClick: () => setEditingVehicle(v),
          },
          isManager && {
            key: 'price',
            label: 'Điều chỉnh giá / cọc',
            icon: 'dollar',
            tone: 'primary',
            onClick: () => setPricingVehicle(v),
          },
          {
            key: 'battery',
            label: 'Cập nhật pin',
            icon: 'battery',
            disabled: !canBattery,
            onClick: () => setBatteryVehicle(v),
          },
          {
            key: 'move',
            label: 'Điều chuyển trạm',
            icon: 'arrowLeftRight',
            disabled: !canMove,
            onClick: () => setMovingVehicle(v),
          },
          v.status === 'MAINTENANCE'
            ? {
                key: 'reopen',
                label: 'Mở lại cho thuê',
                icon: 'checkCircle',
                disabled: !canReopen,
                title: isManager ? 'Mở lại xe sau bảo trì' : 'Chỉ tài khoản quản lý được mở lại xe',
                onClick: () => setStatusVehicle(v),
              }
            : {
                key: 'maintenance',
                label: 'Chuyển bảo trì',
                icon: 'wrench',
                tone: 'danger',
                disabled: !canMaintenance,
                onClick: () => setStatusVehicle(v),
              },
        ].filter(Boolean);

        return (
          <div className="action-group">
            <Link to={`/admin/vehicles/${v.id}`} className="btn btn-outline btn-sm">
              Chi tiết
            </Link>
            <RowActionMenu items={menuItems} label={`Thao tác cho xe ${v.name}`} />
          </div>
        );
      },
    },
  ];

  return (
    <div className="admin-vehicle-list">
      <div className="page-header">
        <div>
          <h2>Quản lý xe máy điện</h2>
          <p className="muted">
            Tìm nhanh theo tên, biển số hoặc dòng xe. Bấm biểu tượng ⋯ ở cuối dòng để đổi giá, pin, điều chuyển hoặc bảo trì.
          </p>
        </div>
        <div className="page-header-actions">
          <form onSubmit={handleQuickLookup} className="row-wrap">
            <input
              type="search"
              aria-label="Mở nhanh theo ID xe"
              placeholder="Mở nhanh ID xe (VD: 101)"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              className="quick-lookup-input"
            />
            <Button type="submit" size="sm" disabled={!isPositiveIdString(lookupId)}>
              Xem xe
            </Button>
          </form>
          {isManager && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={15} />
              <span>Thêm xe mới</span>
            </Button>
          )}
        </div>
      </div>

      <FilterBar onReset={resetFilters}>
        <TextField
          label="Tìm kiếm xe"
          type="search"
          placeholder="Tên xe, biển số hoặc dòng xe..."
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setPage(1);
          }}
        />
        <SelectField
          label="Trạm hiện tại"
          value={stationId}
          placeholder="Tất cả trạm"
          options={stations.map((s) => ({
            value: s.id,
            label: s.name,
          }))}
          onChange={(e) => {
            setStationId(e.target.value);
            setPage(1);
          }}
        />
        <TextField
          label="Dòng xe (đúng tên)"
          type="search"
          placeholder="VinFast Feliz S"
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            setPage(1);
          }}
        />
        <TextField
          label="Tìm nhanh tên / biển số (trang hiện tại)"
          type="search"
          placeholder="VD: EV-001"
          value={nameSearch}
          onChange={(e) => setNameSearch(e.target.value)}
        />
        <SelectField
          label="Trạng thái"
          value={status}
          placeholder="Tất cả"
          options={VEHICLE_STATUS_OPTIONS}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        />
      </FilterBar>

      {normalizedNameSearch && !vehiclesQuery.loading && !vehiclesQuery.error && (
        <div className="alert alert-info" role="status">
          Đang lọc nhanh trên trang {page}: khớp <strong>{visibleVehicles.length}</strong> /{' '}
          <strong>{loadedVehicles.length}</strong> xe đã tải. Để tìm chính xác trên toàn hệ thống,
          hãy dùng bộ lọc <strong>Dòng xe</strong> hoặc <strong>Trạm hiện tại</strong>.
        </div>
      )}

      <DataTable
        columns={columns}
        rows={visibleVehicles}
        loading={vehiclesQuery.loading}
        error={vehiclesQuery.error}
        onRetry={reloadAll}
        meta={vehiclesQuery.meta}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        emptyTitle="Không tìm thấy xe máy điện phù hợp"
        emptyHint={
          normalizedNameSearch
            ? 'Không có xe nào trên trang hiện tại khớp từ khóa; thử sang trang khác hoặc xóa bộ lọc.'
            : 'Thử xóa bộ lọc hoặc thêm xe máy điện mới.'
        }
        emptyAction={
          <Button size="sm" onClick={resetFilters}>
            Xóa bộ lọc
          </Button>
        }
      />

      {(creating || editingVehicle) && (
        <VehicleFormModal
          vehicle={editingVehicle}
          stations={stations}
          onClose={() => {
            setCreating(false);
            setEditingVehicle(null);
          }}
          onSuccess={() => {
            setCreating(false);
            setEditingVehicle(null);
            reloadAll();
          }}
        />
      )}

      {batteryVehicle && (
        <VehicleBatteryModal
          vehicle={batteryVehicle}
          onClose={() => setBatteryVehicle(null)}
          onSuccess={() => {
            setBatteryVehicle(null);
            reloadAll();
          }}
        />
      )}

      {movingVehicle && (
        <VehicleMoveModal
          vehicle={movingVehicle}
          stations={stations}
          onClose={() => setMovingVehicle(null)}
          onSuccess={() => {
            setMovingVehicle(null);
            reloadAll();
          }}
        />
      )}

      {statusVehicle && (
        <VehicleStatusModal
          vehicle={statusVehicle}
          onClose={() => setStatusVehicle(null)}
          onSuccess={() => {
            setStatusVehicle(null);
            reloadAll();
          }}
        />
      )}

      {pricingVehicle && (
        <PriceCreateModal
          initialVehicle={pricingVehicle}
          onClose={() => setPricingVehicle(null)}
          onSuccess={() => {
            setPricingVehicle(null);
            reloadAll();
          }}
        />
      )}
    </div>
  );
}
