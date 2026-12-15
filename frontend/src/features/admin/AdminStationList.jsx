import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, FilterBar, Pagination, SelectField, TextField } from '../../components/ui';
import StationMap from '../../components/maps/StationMap.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { useDebouncedValue } from '../../lib/hooks.js';
import { AsyncSection, ToneBadge, formatStationOperatingHours } from '../../lib/primitives.jsx';
import { useAsync } from '../../lib/useAsync.js';
import { listAdminStations } from '../../services/fleetApi';
import AdminTable from './AdminTable.jsx';
import StationFormModal from './StationFormModal.jsx';

// lib/statusVocabulary has no station domain yet (lib zone, Phase 5 owner);
// labels/tones match develop's stationStatus config exactly.
const STATION_STATUS = {
  ACTIVE: { label: 'Đang hoạt động', tone: 'success' },
  INACTIVE: { label: 'Ngừng hoạt động', tone: 'danger' },
};

export default function AdminStationList() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';

  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [editingStation, setEditingStation] = useState(null);
  const [creating, setCreating] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [selectedStationId, setSelectedStationId] = useState(null);

  const stationsQuery = useAsync(
    ({ signal }) =>
      listAdminStations(
        {
          status: status || undefined,
          q: debouncedQuery.trim() || undefined,
          page,
          page_size: pageSize,
        },
        { signal }
      ),
    [status, debouncedQuery, page, pageSize]
  );
  const { data, meta, loading, error, reload } = stationsQuery;

  const resetFilters = () => {
    setStatus('');
    setQuery('');
    setPage(1);
  };

  const headers = [
    'ID',
    'Tên trạm',
    'Địa chỉ',
    'Tọa độ',
    'Giờ mở cửa',
    'Đang đỗ / Sức chứa',
    'Chỗ trống',
    'Xe sẵn sàng thuê',
    'Trạng thái',
    ...(isManager ? ['Thao tác'] : []),
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Quản lý trạm xe máy điện</h2>
          <p className="muted">
            Quản lý toàn bộ trạm đang hoạt động và tạm ngưng, theo dõi sức chứa, chỗ trả trống và số xe sẵn sàng.
          </p>
        </div>
        <div className="page-header-actions">
          <Button variant="secondary" onClick={() => setShowMap((v) => !v)}>
            {showMap ? 'Ẩn bản đồ' : 'Xem bản đồ trạm'}
          </Button>
          {isManager && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              + Tạo trạm mới
            </Button>
          )}
        </div>
      </div>

      <FilterBar onReset={resetFilters}>
        <TextField
          label="Tìm tên hoặc địa chỉ"
          type="search"
          placeholder="Ví dụ: Cầu Giấy, Xuân Thủy..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <SelectField
          label="Trạng thái"
          value={status}
          placeholder="Tất cả trạng thái"
          options={[
            { value: 'ACTIVE', label: 'Đang hoạt động' },
            { value: 'INACTIVE', label: 'Ngừng hoạt động' },
          ]}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        />
      </FilterBar>

      {showMap && !loading && !error && (data || []).length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <StationMap
            stations={data || []}
            mode="admin"
            selectedStationId={selectedStationId}
            onSelectStation={(st) => setSelectedStationId(String(st.id))}
            onEditStation={isManager ? (st) => setEditingStation(st) : null}
            heightVariant="compact"
            ariaLabel="Bản đồ giám sát mạng lưới trạm vận hành"
          />
        </div>
      )}

      <AsyncSection
        query={stationsQuery}
        skeleton={(
          <div role="status" aria-label="Đang tải danh sách trạm">
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </div>
        )}
        empty={(
          <div className="state-block">
            <p className="state-title">Không có trạm nào phù hợp</p>
            <p className="state-text">Thử xóa bộ lọc hoặc tạo trạm mới.</p>
            <Button size="sm" onClick={resetFilters}>
              Xóa bộ lọc
            </Button>
          </div>
        )}
      >
        {(stations) => (
          <>
            <AdminTable headers={headers}>
              {(stations || []).map((s) => {
                const stationStatus = STATION_STATUS[s.status] ?? { label: s.status, tone: 'neutral' };
                return (
                  <tr key={s.id}>
                    <td>#{s.id}</td>
                    <td>{s.name}</td>
                    <td>{s.address}</td>
                    <td>{s.latitude}, {s.longitude}</td>
                    <td>{formatStationOperatingHours(s)}</td>
                    <td>{s.occupied_spaces} / {s.capacity}</td>
                    <td>
                      {s.available_spaces <= 0 ? (
                        <ToneBadge tone="danger">{`Đầy (${s.available_spaces})`}</ToneBadge>
                      ) : s.available_spaces === 1 ? (
                        <ToneBadge tone="warning">Sắp đầy (1)</ToneBadge>
                      ) : (
                        <span>{s.available_spaces}</span>
                      )}
                    </td>
                    <td>
                      <Link to={`/admin/vehicles?station_id=${s.id}`}>{s.available_vehicle_count} xe</Link>
                    </td>
                    <td><ToneBadge tone={stationStatus.tone}>{stationStatus.label}</ToneBadge></td>
                    {isManager && (
                      <td>
                        <Button size="sm" onClick={() => setEditingStation(s)}>
                          Sửa trạm
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </AdminTable>
            <Pagination
              meta={meta}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </>
        )}
      </AsyncSection>

      {(creating || editingStation) && (
        <StationFormModal
          station={editingStation}
          onClose={() => {
            setCreating(false);
            setEditingStation(null);
          }}
          onSuccess={() => {
            setCreating(false);
            setEditingStation(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
