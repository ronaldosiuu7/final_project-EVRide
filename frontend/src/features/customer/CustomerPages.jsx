import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Icon } from '../../lib/icons.jsx';

const ACTIVE_STATUSES = ['RESERVED', 'IN_RENT', 'RETURN_PENDING'];
const RENTAL_LABELS = { RESERVED: 'Đang giữ xe', IN_RENT: 'Đang thuê', RETURN_PENDING: 'Chờ trả xe' };

export function CustomerOverview() {
  const [activeRental, setActiveRental] = useState(null);

  useEffect(() => {
    let alive = true;
    api.getRentals({ page: 1, page_size: 20 })
      .then(({ data }) => { if (alive) setActiveRental((data || []).find((item) => ACTIVE_STATUSES.includes(item.status)) || null); })
      .catch(() => { if (alive) setActiveRental(null); });
    return () => { alive = false; };
  }, []);

  return (
    <div className="customer-page">
      <header className="customer-page-head">
        <h1>Tổng quan</h1>
        <p>Chào mừng bạn trở lại EVRide. Theo dõi chuyến xe của bạn chỉ với một lần chạm.</p>
      </header>
      {activeRental && (
        <Link className="customer-active-rental" to="/app/rentals">
          <span className="customer-card-icon"><Icon name="bike" size={24} /></span>
          <span>
            <strong>Bạn đang có chuyến xe hoạt động</strong>
            <small>Mã chuyến {activeRental.id} · {RENTAL_LABELS[activeRental.status] || activeRental.status}</small>
          </span>
          <Icon name="arrowRight" size={20} />
        </Link>
      )}
      <div className="customer-card-grid ev-stagger">
        <section className="customer-card">
          <span className="customer-card-icon"><Icon name="bike" size={24} /></span>
          <h2>Chuyến đang hoạt động</h2>
          <p>Giữ xe 30 phút, theo dõi chuyến đi và xem báo giá trả xe từ máy chủ.</p>
          <Link className="customer-primary-link" to="/app/rentals">Xem Thuê xe & chuyến đi <Icon name="arrowRight" size={16} /></Link>
        </section>
        <section className="customer-card">
          <span className="customer-card-icon"><Icon name="wallet" size={24} /></span>
          <h2>Ví của bạn</h2>
          <p>Kiểm tra số dư, nạp tiền demo và xem lại lịch sử giao dịch.</p>
          <Link className="customer-secondary-link" to="/app/wallet">Đi tới Ví & giao dịch</Link>
        </section>
      </div>
    </div>
  );
}

export function PhasePlaceholder({ title, description, phase, icon = 'grid' }) {
  return (
    <div className="customer-page">
      <header className="customer-page-head">
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <section className="customer-placeholder">
        <span className="customer-card-icon"><Icon name={icon} size={26} /></span>
        <h2>Đang chuẩn bị</h2>
        <p>Nội dung này sẽ được triển khai ở <strong>{phase}</strong> của Issue #15.</p>
        <Link className="customer-secondary-link" to="/app">Quay về Tổng quan</Link>
      </section>
    </div>
  );
}
