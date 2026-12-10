import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth, isCustomer } from '../../lib/auth.jsx';
import { Icon } from '../../lib/icons.jsx';

export default function NotFoundPage() {
  const { status, user } = useAuth();
  return (
    <div className="customer-app">
      <div className="customer-status-page">
        <span className="customer-status-code">404</span>
        <h1>Không tìm thấy trang</h1>
        <p>Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển.</p>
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
