import React from 'react';

/**
 * Chặn lỗi runtime không mong muốn ở tầng React, tránh trắng trang và không để lộ stack trace kỹ thuật ra giao diện.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Không in stack trace nhạy cảm ra console trình duyệt ở production.
  }

  handleReload = () => {
    this.setState({ hasError: false });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="auth-gate">
          <div className="auth-card stack-md" role="alert">
            <div className="auth-card-header">
              <span className="badge badge-danger">Lỗi hiển thị</span>
              <h1>Đã xảy ra sự cố không mong muốn</h1>
              <p className="muted">
                Giao diện gặp lỗi trong quá trình xử lý. Vui lòng tải lại trang hoặc liên hệ bộ phận kỹ thuật nếu lỗi tiếp diễn.
              </p>
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={this.handleReload}>
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
