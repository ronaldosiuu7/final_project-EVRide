import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth, isCustomer } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

export default function ForbiddenPage() {
  const { status, user } = useAuth();
  return (
    <div className="customer-app">
      <div className="customer-status-page">
        <span className="customer-status-code">403</span>
        <h1>Không có quyền truy cập</h1>
        <p>Tài khoản của bạn không đủ quyền để mở khu vực khách hàng của EVRide.</p>
        <div className="customer-status-actions">
          <Link className="customer-primary-link" to="/"><Icon name="home" size={17} /> Về Landing Page</Link>
          {status === 'authenticated' && isCustomer(user) && (
            <Link className="customer-secondary-link" to="/app">Vào Tài khoản của tôi</Link>
          )}
        </div>
      </div>
    </div>
  );
}
