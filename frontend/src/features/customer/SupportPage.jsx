import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, extractFieldErrors } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { getIdempotencyKey } from '../../lib/idempotency.js';
import { EmptyState, ErrorState } from '../landing/ui.jsx';
import { Pagination } from './shared.jsx';
import { uploadImage, validateImage } from './upload.js';

// Exact FAQ questions from GET /api/v1/faq so the backend matcher returns a cited answer.
const QUICK_QUESTIONS = [
  'Tôi được giữ xe bao lâu?',
  'Xe cần bao nhiêu pin để thuê?',
  'Tôi có thể trả xe ở trạm khác không?',
  'Tiền cọc được thu khi nào?',
];

const TICKET_STATUS = {
  OPEN: { label: 'Mở', tone: 'warning' },
  IN_PROGRESS: { label: 'Đang xử lý', tone: 'info' },
  RESOLVED: { label: 'Đã giải quyết', tone: 'success' },
  CLOSED: { label: 'Đã đóng', tone: 'neutral' },
};

function sourceIdFrom(url) {
  const clean = String(url || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  return decodeURIComponent(clean.split('/').pop() || '');
}

function ChatTab({ onOpenTickets }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [source, setSource] = useState(null);
  const controllerRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);

  const send = async (text) => {
    const message = String(text || '').trim();
    if (!message || busy) return;
    setInput('');
    setError(null);
    setMessages((current) => [...current, { role: 'user', text: message }]);
    controllerRef.current?.abort();
    controllerRef.current = new AbortController();
    setBusy(true);
    try {
      const { data } = await api.chat(message, { signal: controllerRef.current.signal });
      setMessages((current) => [...current, { role: 'bot', text: data?.reply || 'Không có phản hồi.', sources: data?.sources || [] }]);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      const overloaded = [429, 500, 503].includes(err?.status);
      setError({
        text: overloaded
          ? 'Trợ lý FAQ đang quá tải. Thử lại hoặc mở ticket để được hỗ trợ.'
          : err?.message || 'Không gửi được câu hỏi.',
        retry: () => send(message),
      });
    } finally {
      setBusy(false);
    }
  };

  const showSource = async (item) => {
    const id = sourceIdFrom(item.url);
    if (!id) return;
    try {
      const { data } = await api.faqSource(id);
      setSource({ title: item.title, text: String(data || '') });
    } catch (err) {
      setSource({ title: item.title, text: err?.message || 'Không tải được nguồn.' });
    }
  };

  return (
    <div className="support-chat">
      <div className="support-chat-log" aria-live="polite">
        {messages.length === 0 && <p className="wal-hint">Đặt câu hỏi về thuê xe, giữ xe, cọc hoặc trả xe.</p>}
        {messages.map((item, index) => (
          <div className={`support-bubble ${item.role}`} key={index}>
            <p>{item.text}</p>
            {(item.sources || []).length > 0 && (
              <div className="support-sources">
                {item.sources.map((sourceItem, sourceIndex) => (
                  <button type="button" key={`${sourceItem.url}-${sourceIndex}`} onClick={() => showSource(sourceItem)}>
                    <Icon name="external" size={14} /> {sourceItem.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && <p className="wal-hint support-typing" aria-live="polite">Trợ lý đang phản hồi</p>}
        <div ref={endRef} />
      </div>
      {error && (
        <div className="wal-alert" role="alert">
          {error.text}
          <div className="support-error-actions">
            <button type="button" onClick={error.retry}>Thử lại</button>
            <button type="button" onClick={onOpenTickets}>Mở ticket hỗ trợ</button>
          </div>
        </div>
      )}
      <div className="support-quick" role="group" aria-label="Câu hỏi gợi ý">
        {QUICK_QUESTIONS.map((question) => <button type="button" key={question} onClick={() => send(question)} disabled={busy}>{question}</button>)}
      </div>
      <form className="support-chat-form" onSubmit={(event) => { event.preventDefault(); send(input); }}>
        <input aria-label="Câu hỏi của bạn" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Nhập câu hỏi…" maxLength={2000} />
        <button type="submit" className="hist-primary" disabled={busy || !input.trim()}>Gửi</button>
      </form>
      {source && (
        <Overlay open onClose={() => setSource(null)} label={`Nguồn: ${source.title}`}>
          <div className="support-source">
            <div className="modal-head">
              <h2>{source.title}</h2>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => setSource(null)} aria-label="Đóng nguồn"><Icon name="close" size={19} /></button>
            </div>
            <pre>{source.text}</pre>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function TicketDetail({ ticketId, onClose }) {
  const [ticket, setTicket] = useState(null);
  const [attachments, setAttachments] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api.getTicket(ticketId).then(({ data }) => { if (alive) setTicket(data); }).catch((err) => { if (alive) setError(err); });
    api.getTicketAttachments({ owner_type: 'SUPPORT_TICKET', owner_id: ticketId })
      .then(({ data }) => { if (alive) setAttachments(data || []); })
      .catch(() => { if (alive) setAttachments([]); });
    return () => { alive = false; };
  }, [ticketId]);

  return (
    <Overlay open onClose={onClose} label="Chi tiết ticket">
      <div className="support-detail">
        <div className="modal-head">
          <h2>{ticket?.title || `Ticket ${ticketId}`}</h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Đóng ticket"><Icon name="close" size={19} /></button>
        </div>
        {error && <ErrorState error={error} />}
        {ticket && (
          <>
            <p><strong>{TICKET_STATUS[ticket.status]?.label || ticket.status}</strong> · {formatDateTime(ticket.created_at)}</p>
            <p>{ticket.description}</p>
            {ticket.resolution_note && <div className="support-resolution"><strong>Phản hồi:</strong><p>{ticket.resolution_note}</p></div>}
            <div className="support-sources">
              {attachments.map((item) => {
                const fileId = item.file_id || item.id;
                return <span key={item.id || fileId}>Ảnh đính kèm: {fileId}</span>;
              })}
              {attachments.length === 0 && <span className="wal-hint">Không có ảnh đính kèm.</span>}
            </div>
          </>
        )}
      </div>
    </Overlay>
  );
}

function TicketsTab({ rentals, onCreate }) {
  const [tickets, setTickets] = useState([]);
  const [meta, setMeta] = useState({});
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [openId, setOpenId] = useState(null);
  const [rentalId, setRentalId] = useState(rentals[0]?.id || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);
  const [notice, setNotice] = useState('');
  const titleRef = useRef(null);
  const descRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.getTickets({ page, page_size: 10 })
      .then(({ data, meta: responseMeta }) => { if (alive) { setTickets(data || []); setMeta(responseMeta || {}); setLoading(false); } })
      .catch((err) => { if (alive) { setError(err); setLoading(false); } });
    return () => { alive = false; };
  }, [page, reload]);

  useEffect(() => {
    if (busy || !Object.keys(errors).length) return;
    const refs = { title: titleRef, description: descRef };
    refs[Object.keys(errors)[0]]?.current?.focus();
  }, [busy, errors]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !rentalId) return;
    setBusy(true);
    setErrors({});
    setNotice('');
    try {
      const { data } = await api.createTicket(rentalId, { title: title.trim(), description: description.trim() });
      if (file) {
        const fileId = await uploadImage(file);
        await api.attachTicketEvidence(fileId, { purpose: 'TICKET_EVIDENCE', support_ticket_id: String(data.id) }, getIdempotencyKey('ticket-evidence', String(data.id)));
      }
      setTitle(''); setDescription(''); setFile(null);
      setNotice('Đã gửi ticket hỗ trợ.');
      setReload((n) => n + 1);
      onCreate?.();
    } catch (err) {
      const fields = extractFieldErrors(err);
      if (Object.keys(fields).length) setErrors(fields);
      else setNotice(err?.message || 'Không gửi được ticket.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="support-tickets">
      <section className="wal-card">
        <h2>Tạo ticket mới</h2>
        <p className="wal-hint">Backend không có trường danh mục; hãy ghi rõ chủ đề và mô tả. Ticket gắn với một chuyến thuê.</p>
        <form className="support-form" onSubmit={submit} noValidate>
          <label>Chuyến thuê
            <select value={rentalId} onChange={(event) => setRentalId(event.target.value)}>
              <option value="">Chọn chuyến thuê</option>
              {rentals.map((item) => <option value={item.id} key={item.id}>{item.id} · {item.vehicle_name || item.vehicle_id}</option>)}
            </select>
          </label>
          <label>Chủ đề
            <input ref={titleRef} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} aria-invalid={Boolean(errors.title)} />
            {errors.title && <span className="customer-field-error">{errors.title}</span>}
          </label>
          <label>Mô tả
            <textarea ref={descRef} value={description} maxLength={5000} onChange={(event) => setDescription(event.target.value)} aria-invalid={Boolean(errors.description)} />
            {errors.description && <span className="customer-field-error">{errors.description}</span>}
          </label>
          <label>Ảnh minh họa (JPEG/PNG/WebP, ≤10 MB)
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
              const picked = event.target.files?.[0];
              const problem = picked ? validateImage(picked) : null;
              setNotice(problem || '');
              setFile(problem ? null : picked);
            }} />
          </label>
          <button type="submit" className="hist-primary" disabled={busy || !rentalId}>{busy ? 'Đang gửi…' : 'Gửi ticket'}</button>
        </form>
        {notice && <p className="wal-alert" role="status">{notice}</p>}
      </section>

      <section className="wal-card">
        <h2>Ticket của tôi</h2>
        {loading && <p className="wal-hint">Đang tải ticket…</p>}
        {error && <ErrorState error={error} onRetry={() => setReload((n) => n + 1)} />}
        {!loading && !error && tickets.length === 0 && <EmptyState title="Chưa có ticket" text="Các yêu cầu hỗ trợ của bạn sẽ xuất hiện tại đây." />}
        <div className="wal-list ev-stagger">
          {tickets.map((item) => (
            <button type="button" className="hist-item" key={item.id} onClick={() => setOpenId(item.id)}>
              <span className="hist-item-main">
                <strong>{item.title}</strong>
                <small>{formatDateTime(item.created_at)}</small>
              </span>
              <span className={`customer-status-badge tone-${TICKET_STATUS[item.status]?.tone || 'neutral'}`}>{TICKET_STATUS[item.status]?.label || item.status}</span>
            </button>
          ))}
        </div>
        <Pagination
          page={page}
          totalPages={Math.max(1, Math.ceil(Number(meta.total || 0) / 10))}
          total={meta.total}
          label="ticket"
          onPrev={() => setPage((n) => n - 1)}
          onNext={() => setPage((n) => n + 1)}
        />
      </section>
      {openId && <TicketDetail ticketId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function IncidentTab({ rentals, onOpenTickets }) {
  const [rentalId, setRentalId] = useState(rentals[0]?.id || '');
  const [category, setCategory] = useState('Hỏng xe');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState(null);
  const [useGps, setUseGps] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const descRef = useRef(null);

  useEffect(() => {
    if (Object.keys(errors).length) descRef.current?.focus();
  }, [errors]);

  const submit = async (event) => {
    event.preventDefault();
    if (!rentalId || busy) return;
    if (!description.trim()) {
      setErrors({ description: 'Vui lòng mô tả sự cố để nhân viên tiếp nhận đúng.' });
      return;
    }
    setBusy(true);
    setNotice('');
    setErrors({});
    try {
      let coordinates = '';
      if (useGps && navigator.geolocation) {
        coordinates = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(
          (position) => resolve(`Vị trí: ${position.coords.latitude}, ${position.coords.longitude}`),
          () => resolve('Không lấy được vị trí.'),
          { timeout: 6000 },
        ));
      }
      const { data } = await api.createTicket(rentalId, {
        title: `[Sự cố] ${category}`,
        description: `${description.trim()}\n${coordinates}`.trim(),
      });
      if (file) {
        const fileId = await uploadImage(file);
        await api.attachTicketEvidence(fileId, { purpose: 'TICKET_EVIDENCE', support_ticket_id: String(data.id) }, getIdempotencyKey('ticket-evidence', String(data.id)));
      }
      setNotice('Đã gửi báo cáo sự cố dưới dạng ticket. Nhân viên sẽ tiếp nhận.');
      setDescription(''); setFile(null);
    } catch (err) {
      const fields = extractFieldErrors(err);
      if (Object.keys(fields).length) setErrors(fields);
      else setNotice(err?.message || 'Không gửi được báo cáo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wal-card">
      <h2>Báo cáo sự cố qua ticket</h2>
      <p className="wal-alert">Backend không có endpoint cho khách tạo hồ sơ sự cố trực tiếp. Báo cáo được gửi dưới dạng ticket kèm ảnh; nhân viên STAFF/MANAGER sẽ tiếp nhận.</p>
      <form className="support-form" onSubmit={submit}>
        <label>Chuyến liên quan
          <select value={rentalId} onChange={(event) => setRentalId(event.target.value)}>
            <option value="">Chọn chuyến</option>
            {rentals.map((item) => <option value={item.id} key={item.id}>{item.id} · {item.vehicle_name || item.vehicle_id}</option>)}
          </select>
        </label>
        <label>Loại sự cố
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            {['Hỏng xe', 'Hết pin', 'Tai nạn', 'Lỗi khóa trạm', 'Khác'].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label>Mô tả
          <textarea ref={descRef} value={description} maxLength={5000} aria-invalid={Boolean(errors.description)} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: undefined })); }} placeholder="Mô tả sự cố…" />
          {errors.description && <span className="customer-field-error">{errors.description}</span>}
          {errors.title && <span className="customer-field-error">{errors.title}</span>}
        </label>
        <label>Ảnh hiện trường
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
            const picked = event.target.files?.[0];
            const problem = picked ? validateImage(picked) : null;
            setNotice(problem || '');
            setFile(problem ? null : picked);
          }} />
        </label>
        <label className="customer-check"><input type="checkbox" checked={useGps} onChange={(event) => setUseGps(event.target.checked)} /> Gắn vị trí hiện tại (nếu cho phép)</label>
        <button type="submit" className="hist-primary" disabled={busy || !rentalId}>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
      </form>
      {notice && <p className="wal-alert" role="status">{notice}</p>}
      <button type="button" className="rent-secondary" onClick={onOpenTickets}>Xem ticket của tôi</button>
      {!rentals.length && <p className="wal-hint">Chưa có chuyến để báo cáo. <Link to="/app/history">Xem lịch sử chuyến</Link></p>}
    </section>
  );
}

export default function SupportPage() {
  const [tab, setTab] = useState('chat');
  const [rentals, setRentals] = useState([]);

  useEffect(() => {
    let alive = true;
    api.getRentals({ page: 1, page_size: 20 })
      .then(({ data }) => { if (alive) setRentals(data || []); })
      .catch(() => { if (alive) setRentals([]); });
    return () => { alive = false; };
  }, []);

  return (
    <div className="customer-page wal-grid ev-stagger">
      <header className="customer-page-head">
        <h1>Hỗ trợ & FAQ</h1>
        <p>Trợ lý FAQ nhanh, ticket hỗ trợ và báo cáo sự cố</p>
      </header>
      <div className="customer-tabs" role="tablist" aria-label="Hỗ trợ">
        <button type="button" role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'is-active' : ''} onClick={() => setTab('chat')}><Icon name="messageCircle" size={17} /> Chatbot FAQ</button>
        <button type="button" role="tab" aria-selected={tab === 'tickets'} className={tab === 'tickets' ? 'is-active' : ''} onClick={() => setTab('tickets')}><Icon name="fileText" size={17} /> Ticket hỗ trợ</button>
        <button type="button" role="tab" aria-selected={tab === 'incident'} className={tab === 'incident' ? 'is-active' : ''} onClick={() => setTab('incident')}><Icon name="alert" size={17} /> Báo cáo sự cố qua ticket</button>
      </div>
      {tab === 'chat' && <div key="chat" className="ev-enter"><ChatTab onOpenTickets={() => setTab('tickets')} /></div>}
      {tab === 'tickets' && <div key="tickets" className="ev-enter"><TicketsTab rentals={rentals} /></div>}
      {tab === 'incident' && <div key="incident" className="ev-enter"><IncidentTab rentals={rentals} onOpenTickets={() => setTab('tickets')} /></div>}
    </div>
  );
}
