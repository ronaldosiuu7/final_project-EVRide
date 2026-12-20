import React from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../lib/icons.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { RollingText } from './ui.jsx';

// Unified closing CTA + footer over one shared halftone backdrop
// (.landing-closing-shell). Interface: no props — it reads auth state via
// useAuth, like PromotionsSection above.
export function LandingClosingFooter() {
  const { status, openAuth } = useAuth();
  const authenticated = status === 'authenticated';
  return (
    <div className="landing-closing-shell">
      <div className="landing-closing-bg" aria-hidden="true" />
      <section className="landing-closing-cta" aria-label="Tìm trạm xe EVRide gần bạn">
        <div className="landing-closing-inner landing-closing-cta-inner">
          <h2>
            <span>Trạm xe phủ khắp phố.</span>
            <span>Hành trình do bạn chọn.</span>
          </h2>
          <Link className="btn landing-closing-btn" to="/map" aria-label="Tìm trạm xe">
            <RollingText text="Tìm trạm xe" /> <Icon name="arrowRight" size={17} className="cta-arrow" />
          </Link>
        </div>
        <div className="landing-closing-city" aria-hidden="true" data-reveal>
          <svg viewBox="0 0 1200 180" preserveAspectRatio="xMidYMax slice" shapeRendering="crispEdges" focusable="false">
            <g className="city-far">
              <rect x="0" y="98" width="70" height="82" />
              <rect x="70" y="78" width="50" height="102" />
              <rect x="120" y="108" width="80" height="72" />
              <rect x="200" y="68" width="60" height="112" />
              <rect x="230" y="58" width="16" height="10" />
              <rect x="237" y="34" width="4" height="24" />
              <rect x="260" y="96" width="70" height="84" />
              <rect x="330" y="80" width="60" height="100" />
              <rect x="390" y="112" width="90" height="68" />
              <rect x="480" y="64" width="70" height="116" />
              <rect x="502" y="44" width="28" height="20" />
              <rect x="514" y="24" width="4" height="20" />
              <rect x="550" y="94" width="60" height="86" />
              <rect x="610" y="74" width="80" height="106" />
              <rect x="690" y="104" width="70" height="76" />
              <rect x="760" y="60" width="80" height="120" />
              <rect x="780" y="42" width="40" height="18" />
              <rect x="796" y="26" width="4" height="16" />
              <rect x="840" y="90" width="60" height="90" />
              <rect x="900" y="72" width="70" height="108" />
              <rect x="918" y="56" width="34" height="16" />
              <rect x="970" y="106" width="80" height="74" />
              <rect x="1050" y="82" width="60" height="98" />
              <rect x="1072" y="66" width="14" height="16" />
              <rect x="1110" y="100" width="90" height="80" />
            </g>
            <g className="city-windows">
              <rect x="14" y="112" width="8" height="10" />
              <rect x="34" y="112" width="8" height="10" className="is-dim" />
              <rect x="54" y="112" width="8" height="10" />
              <rect x="82" y="92" width="8" height="10" />
              <rect x="100" y="108" width="8" height="10" className="is-dim" />
              <rect x="82" y="124" width="8" height="10" />
              <rect x="214" y="82" width="8" height="10" />
              <rect x="234" y="98" width="8" height="10" className="is-dim" />
              <rect x="214" y="114" width="8" height="10" />
              <rect x="234" y="114" width="8" height="10" />
              <rect x="494" y="78" width="8" height="10" className="is-dim" />
              <rect x="514" y="78" width="8" height="10" />
              <rect x="494" y="94" width="8" height="10" />
              <rect x="514" y="110" width="8" height="10" className="is-dim" />
              <rect x="494" y="126" width="8" height="10" />
              <rect x="624" y="88" width="8" height="10" />
              <rect x="644" y="88" width="8" height="10" className="is-dim" />
              <rect x="664" y="88" width="8" height="10" />
              <rect x="774" y="74" width="8" height="10" />
              <rect x="794" y="74" width="8" height="10" className="is-dim" />
              <rect x="814" y="90" width="8" height="10" />
              <rect x="774" y="106" width="8" height="10" className="is-dim" />
              <rect x="794" y="106" width="8" height="10" />
              <rect x="914" y="86" width="8" height="10" className="is-dim" />
              <rect x="934" y="86" width="8" height="10" />
              <rect x="914" y="102" width="8" height="10" />
              <rect x="1064" y="96" width="8" height="10" />
              <rect x="1084" y="96" width="8" height="10" className="is-dim" />
            </g>
            <g className="city-mid">
              <rect x="10" y="134" width="90" height="46" />
              <rect x="110" y="122" width="70" height="58" />
              <rect x="190" y="140" width="110" height="40" />
              <rect x="310" y="126" width="70" height="54" />
              <rect x="390" y="142" width="120" height="38" />
              <rect x="520" y="128" width="80" height="52" />
              <rect x="610" y="110" width="90" height="70" />
              <rect x="710" y="138" width="80" height="42" />
              <rect x="800" y="124" width="70" height="56" />
              <rect x="880" y="142" width="100" height="38" />
              <rect x="990" y="122" width="80" height="58" />
              <rect x="1080" y="134" width="90" height="46" />
              <rect x="1180" y="140" width="20" height="40" />
            </g>
            <g className="city-windows">
              <rect x="22" y="146" width="8" height="10" />
              <rect x="42" y="146" width="8" height="10" className="is-dim" />
              <rect x="62" y="146" width="8" height="10" />
              <rect x="122" y="134" width="8" height="10" className="is-dim" />
              <rect x="142" y="134" width="8" height="10" />
              <rect x="122" y="150" width="8" height="10" />
              <rect x="142" y="150" width="8" height="10" className="is-dim" />
              <rect x="324" y="138" width="8" height="10" />
              <rect x="344" y="138" width="8" height="10" className="is-dim" />
              <rect x="324" y="154" width="8" height="10" className="is-dim" />
              <rect x="624" y="124" width="8" height="10" />
              <rect x="644" y="124" width="8" height="10" className="is-dim" />
              <rect x="664" y="124" width="8" height="10" />
              <rect x="684" y="124" width="8" height="10" className="is-dim" />
              <rect x="624" y="142" width="8" height="10" className="is-dim" />
              <rect x="644" y="142" width="8" height="10" />
              <rect x="664" y="142" width="8" height="10" className="is-dim" />
              <rect x="684" y="142" width="8" height="10" />
              <rect x="814" y="136" width="8" height="10" />
              <rect x="834" y="136" width="8" height="10" className="is-dim" />
              <rect x="814" y="152" width="8" height="10" className="is-dim" />
              <rect x="1004" y="136" width="8" height="10" className="is-dim" />
              <rect x="1024" y="136" width="8" height="10" />
              <rect x="1044" y="136" width="8" height="10" className="is-dim" />
              <rect x="1004" y="152" width="8" height="10" />
              <rect x="1024" y="152" width="8" height="10" className="is-dim" />
              <rect x="1094" y="146" width="8" height="10" />
              <rect x="1114" y="146" width="8" height="10" className="is-dim" />
              <rect x="1134" y="146" width="8" height="10" />
            </g>
            <rect x="0" y="166" width="1200" height="14" className="city-ground" />
            <g className="city-lane">
              <rect x="40" y="172" width="28" height="2" />
              <rect x="150" y="172" width="28" height="2" />
              <rect x="260" y="172" width="28" height="2" />
              <rect x="370" y="172" width="28" height="2" />
              <rect x="480" y="172" width="28" height="2" />
              <rect x="590" y="172" width="28" height="2" />
              <rect x="700" y="172" width="28" height="2" />
              <rect x="810" y="172" width="28" height="2" />
              <rect x="920" y="172" width="28" height="2" />
              <rect x="1030" y="172" width="28" height="2" />
              <rect x="1140" y="172" width="28" height="2" />
            </g>
            <g className="city-scooter">
              <g transform="translate(0 128)">
                <path fill="#142630" d="M4 29h3v-2h7v2h3v9h-3v2H7v-2H4zM37 29h3v-2h7v2h3v9h-3v2h-7v-2h-3z" />
                <path fill="#acc4bb" d="M8 31h5v5H8zM41 31h5v5h-5z" />
                <path fill="#167453" d="M2 26h3v-5h15v4h4v5h9v-5h3V14h5v6h3v5h5v3h-8v-2h-2v6h-4v2H18v-6H2z" />
                <path fill="#c5f563" d="M5 22h14v3H5zM20 30h14v2H20zM38 15h4v6h-4zM42 24h6v2h-6z" />
                <path fill="#142630" d="M7 18h15v4H7zM33 13h8v3h-8zM15 17h12v3h4v8h3v2h-7v-7h-5v-2h-7z" />
                <path fill="#208258" d="M17 10h10v3h4v2h5v3h-8v-2h-4v2H14v-5h3z" />
                <path fill="#152e38" d="M18 2h3V0h7v2h2v8H18z" />
                <path fill="#d6fa71" d="M18 3h3V1h6v2h3v2h-6v5h-6z" />
                <path fill="#fff5b2" d="M25 6h5v2h-5zM42 16h3v4h-3z" />
                <path fill="#ff8058" d="M2 22h3v3H2z" />
              </g>
            </g>
          </svg>
        </div>
      </section>
      <footer className="landing-closing-footer">
        <div className="landing-closing-inner landing-closing-grid">
          <div className="landing-closing-brand">
            <a className="brand" href="#top" aria-label="EVRide — về đầu trang">
              <span className="brand-mark"><Icon name="bolt" size={22} /></span>
              <span className="brand-text" translate="no">EVRide</span>
            </a>
            <p>Thuê xe máy điện tự động theo trạm tại Hà Nội.</p>
          </div>
          <nav className="landing-closing-col" aria-label="Khám phá">
            <p className="landing-closing-col-title">Khám phá</p>
            <ul>
              <li><Link to="/map">Bản đồ trạm</Link></li>
              <li><a href="#stations">Trạm xe</a></li>
              <li><a href="#vehicles">Dòng xe điện</a></li>
              <li><a href="#pricing">Bảng giá</a></li>
            </ul>
          </nav>
          <nav className="landing-closing-col" aria-label="Hướng dẫn">
            <p className="landing-closing-col-title">Hướng dẫn</p>
            <ul>
              <li><a href="#how">Cách thuê xe</a></li>
              <li><a href="#offers">Ưu đãi</a></li>
              <li><a href="#faq">Câu hỏi thường gặp</a></li>
            </ul>
          </nav>
          <div className="landing-closing-col">
            <p className="landing-closing-col-title">Tài khoản</p>
            <ul>
              {authenticated ? (
                <>
                  <li><Link to="/app">Tài khoản của tôi</Link></li>
                  <li><Link to="/app/history">Lịch sử thuê</Link></li>
                </>
              ) : (
                <>
                  <li><button type="button" onClick={() => openAuth({ mode: 'login' })}>Đăng nhập</button></li>
                  <li><button type="button" onClick={() => openAuth({ mode: 'register' })}>Đăng ký</button></li>
                </>
              )}
            </ul>
          </div>
          <div className="landing-closing-col">
            <p className="landing-closing-col-title">Hỗ trợ</p>
            <ul>
              <li><Link to="/app/support">Liên hệ hỗ trợ</Link></li>
              <li><a href="mailto:hotro@evride.vn">hotro@evride.vn</a></li>
              <li><a href="tel:19001234">1900 1234</a></li>
              <li><span>Hà Nội, Việt Nam</span></li>
            </ul>
          </div>
        </div>
        <div className="landing-closing-inner landing-closing-legal">
          <div className="landing-closing-legal-links">
            <details><summary>Điều khoản sử dụng</summary><p>Khách hàng cần tài khoản hợp lệ và đáp ứng điều kiện thuê. Việc giữ xe, bàn giao và quyết toán tuân theo quy định của EVRide tại từng trạm.</p></details>
            <details><summary>Chính sách bảo mật</summary><p>Thông tin cá nhân và giấy tờ chỉ được dùng để xác thực và phục vụ chuyến thuê; EVRide không lưu trữ token đăng nhập trên thiết bị.</p></details>
            <details><summary>Quy chế hoạt động</summary><p>EVRide vận hành theo trạm: nhận xe tại trạm có xe trống, trả xe tại trạm có chỗ trống, cước tính theo thời gian thuê.</p></details>
          </div>
          <span>© 2026 EVRide. Bảo lưu mọi quyền.</span>
        </div>
      </footer>
    </div>
  );
}

