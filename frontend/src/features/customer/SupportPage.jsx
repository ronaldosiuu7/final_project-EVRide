import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, captureIdentity, isSameIdentity } from '../../lib/api.js';
import { useFocusFirstError, useSubmit } from '../../lib/useSubmit.js';
import { getPositionOnce } from '../../lib/geolocation.js';
import { invalidateForEvent, useRentals, useTicketAttachments, useTicketDetail, useTickets } from '../../lib/customerResources.js';
import { formatDateTime } from '../../lib/format.js';
import { Icon } from '../../lib/icons.jsx';
import { Overlay } from '../../lib/overlay.jsx';
import { EmptyState, ErrorState } from '../../lib/primitives.jsx';
import { FaqSourcePanel, faqSourceIdFromUrl } from '../../lib/faqSource.jsx';
import { StatusBadge, SUPPORT_TICKETS_PAGE_SIZE } from './shared.jsx';
import { ListShell } from './listShell.jsx';
import { labelForTicketStatus } from '../../lib/statusVocabulary.js';
import { uploadImage, validateImage } from './upload.js';

// Exact FAQ questions from GET /api/v1/faq so the backend matcher returns a cited answer.
const QUICK_QUESTIONS = [
  'Tôi được giữ xe bao lâu?',
  'Xe cần bao nhiêu pin để thuê?',
  'Tôi có thể trả xe ở trạm khác không?',
  'Tiền cọc được thu khi nào?',
];

function ChatTab({ onOpenTickets }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [selectedSource, setSelectedSource] = useState(null);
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

  const showSource = (item) => {
    if (!faqSourceIdFromUrl(item.url)) return;
    setSelectedSource(item);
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
      {selectedSource && (
        <FaqSourcePanel
          source={selectedSource}
          enabled={Boolean(selectedSource)}
          renderContent={({ loading, error, data, enabled }) => (!enabled || loading ? null : (
            <Overlay open onClose={() => setSelectedSource(null)} label={`Nguồn: ${selectedSource.title}`}>
              <div className="support-source">
                <div className="modal-head">
                  <h2>{selectedSource.title}</h2>
                  <button type="button" className="btn btn-icon btn-ghost" onClick={() => setSelectedSource(null)} aria-label="Đóng nguồn"><Icon name="close" size={19} /></button>
                </div>
                <pre>{error ? (error?.message || 'Không tải được nguồn.') : String(data || '')}</pre>
              </div>
            </Overlay>
          ))}
        />
      )}
    </div>
  );
}

function TicketDetail({ ticketId, onClose }) {
  const ticketQuery = useTicketDetail(ticketId);
  // Attachments are supplementary: a failed load just shows the empty list.
  const attachmentsQuery = useTicketAttachments(ticketId);
  const ticket = ticketQuery.data ?? null;
  const attachments = attachmentsQuery.data ?? [];
  const error = ticketQuery.error;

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
            <p><strong>{labelForTicketStatus(ticket.status)}</strong> · {formatDateTime(ticket.created_at)}</p>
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

function ticketPayload({ title, description }) {
  return { title: title.trim(), description: description.trim() };
}

async function incidentPayload({ category, description, useGps }) {
  let coordinates = '';
  if (useGps) {
    try {
      const [latitude, longitude] = await getPositionOnce({ timeout: 6000 });
      coordinates = `Vị trí: ${latitude}, ${longitude}`;
    } catch {
      coordinates = 'Không lấy được vị trí.';
    }
  }
  return {
    title: `[Sự cố] ${category}`,
    description: `${description.trim()}\n${coordinates}`.trim(),
  };
}

// One implementation of opening a ticket for a rental with optional evidence
// (create, then upload + attach). Incident mode is the same action decorated
// with a category-derived title and optional GPS text in the description; it
// calls no other endpoint. Busy/notice/field-error policy stays local to this
// form, per mode, exactly as the two tabs had it (ADR-0001: no mutation module).
export function TicketForm({ mode, rentals, onCreated, initialRentalId = '' }) {
  const incident = mode === 'incident';
  const [rentalId, setRentalId] = useState(initialRentalId || rentals[0]?.id || '');

  // Deep links from the rentals page (?vehicleId=&rentalId=) preselect the
  // matching trip once the rentals list arrives.
  useEffect(() => {
    if (initialRentalId && rentals.some((item) => String(item.id) === String(initialRentalId))) {
      setRentalId(String(initialRentalId));
    }
  }, [initialRentalId, rentals]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Hỏng xe');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState(null);
  const [useGps, setUseGps] = useState(false);
  const [notice, setNotice] = useState('');
  const [createdTicket, setCreatedTicket] = useState(null); // { id, identity } checkpoint, see submit chain
  const identityRef = useRef(null);
  const titleRef = useRef(null);
  const descRef = useRef(null);

  const form = useSubmit(
    async () => {
      const assertIdentity = () => {
        if (!isSameIdentity(identityRef.current)) {
          throw Object.assign(new Error('Phiên đăng nhập đã thay đổi. Vui lòng thử lại.'), { code: 'IDENTITY_CHANGED' });
        }
      };
      const payload = incident
        ? await incidentPayload({ category, description, useGps })
        : ticketPayload({ title, description });
      assertIdentity();
      // Checkpoint: once the ticket exists its id is kept (scoped to the
      // identity that created it), so a retry after a failed upload/attach
      // resumes at the attach step instead of creating a second ticket.
      let ticketId = createdTicket && isSameIdentity(createdTicket.identity) ? createdTicket.id : null;
      if (!ticketId) {
        const data = await api.createTicket(rentalId, payload);
        ticketId = data.id;
        setCreatedTicket({ id: ticketId, identity: identityRef.current });
      }
      assertIdentity();
      if (file) {
        const fileId = await uploadImage(file);
        assertIdentity();
        await api.attachTicketEvidence(fileId, { purpose: 'TICKET_EVIDENCE', support_ticket_id: String(ticketId) });
      }
      return ticketId;
    },
    {
      onSuccess: () => {
        setCreatedTicket(null);
        if (incident) {
          setNotice('Đã gửi báo cáo sự cố dưới dạng ticket. Nhân viên sẽ tiếp nhận.');
          setDescription(''); setFile(null);
        } else {
          setTitle(''); setDescription(''); setFile(null);
          setNotice('Đã gửi ticket hỗ trợ.');
        }
        // Both modes create a ticket, so the store busts exactly once here,
        // after the full create + evidence chain succeeded.
        invalidateForEvent('ticket-created');
        onCreated?.();
      },
      messageForError: (error, fields) => {
        if (Object.keys(fields).length) return null;
        if (error?.code === 'IDENTITY_CHANGED') {
          setNotice(error.message);
          return null;
        }
        const base = error?.message || (incident ? 'Không gửi được báo cáo.' : 'Không gửi được ticket.');
        return createdTicket
          ? `${base} Ticket đã được tạo — thử lại sẽ đính kèm ảnh vào ticket đó.`
          : base;
      },
    },
  );
  const busy = form.busy;
  const errors = form.fieldErrors;
  useFocusFirstError(errors, busy, { title: titleRef, description: descRef });

  const submit = (event) => {
    event.preventDefault();
    if (!rentalId) return undefined;
    if (incident && !description.trim()) {
      form.setFieldErrors({ description: 'Vui lòng mô tả sự cố để nhân viên tiếp nhận đúng.' });
      return undefined;
    }
    identityRef.current = captureIdentity();
    setNotice('');
    return form.submit();
  };

  const pickFile = (event) => {
    const picked = event.target.files?.[0];
    const problem = picked ? validateImage(picked) : null;
    setNotice(problem || '');
    setFile(problem ? null : picked);
  };

  return (
    <>
      <form className="support-form" onSubmit={submit} noValidate>
        <label>{incident ? 'Chuyến liên quan' : 'Chuyến thuê'}
          <select value={rentalId} onChange={(event) => setRentalId(event.target.value)}>
            <option value="">{incident ? 'Chọn chuyến' : 'Chọn chuyến thuê'}</option>
            {rentals.map((item) => <option value={item.id} key={item.id}>{item.id} · {item.vehicle_name || item.vehicle_id}</option>)}
          </select>
        </label>
        {!incident && (
          <label>Chủ đề
            <input ref={titleRef} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} aria-invalid={Boolean(errors.title)} />
            {errors.title && <span className="customer-field-error">{errors.title}</span>}
          </label>
        )}
        {incident && (
          <label>Loại sự cố
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              {['Hỏng xe', 'Hết pin', 'Tai nạn', 'Lỗi khóa trạm', 'Khác'].map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        )}
        <label>Mô tả
          <textarea ref={descRef} value={description} maxLength={5000} aria-invalid={Boolean(errors.description)} onChange={(event) => { setDescription(event.target.value); form.clearFieldError('description'); }} placeholder={incident ? 'Mô tả sự cố…' : undefined} />
          {errors.description && <span className="customer-field-error">{errors.description}</span>}
        </label>
        <label>{incident ? 'Ảnh hiện trường' : 'Ảnh minh họa (JPEG/PNG/WebP, ≤10 MB)'}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickFile} />
        </label>
        {incident && <label className="customer-check"><input type="checkbox" checked={useGps} onChange={(event) => setUseGps(event.target.checked)} /> Gắn vị trí hiện tại (nếu cho phép)</label>}
        <button type="submit" className="hist-primary" disabled={busy || !rentalId}>{busy ? 'Đang gửi…' : incident ? 'Gửi báo cáo' : 'Gửi ticket'}</button>
      </form>
      {notice && <p className="wal-alert" role="status">{notice}</p>}
      {form.formError && <p className="wal-alert" role="alert">{form.formError}</p>}
    </>
  );
}

function TicketsTab({ rentals, initialRentalId = '' }) {
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);

  const ticketsQuery = useTickets({ page, page_size: SUPPORT_TICKETS_PAGE_SIZE });
  const tickets = ticketsQuery.data ?? [];
  const meta = ticketsQuery.meta ?? {};
  const loading = ticketsQuery.loading;
  const error = ticketsQuery.error;
  const hasData = ticketsQuery.data != null;

  return (
    <div className="support-tickets">
      <section className="wal-card">
        <h2>Tạo ticket mới</h2>
        <p className="wal-hint">Backend không có trường danh mục; hãy ghi rõ chủ đề và mô tả. Ticket gắn với một chuyến thuê.</p>
        <TicketForm mode="ticket" rentals={rentals} initialRentalId={initialRentalId} />
      </section>

      <section className="wal-card">
        <h2>Ticket của tôi</h2>
        <ListShell
          loading={loading}
          error={error}
          hasData={hasData}
          isEmpty={tickets.length === 0}
          onRetry={() => ticketsQuery.reload()}
          skeletonText="Đang tải ticket…"
          empty={<EmptyState title="Chưa có ticket" text="Các yêu cầu hỗ trợ của bạn sẽ xuất hiện tại đây." />}
          pagination={{
            page,
            totalPages: Math.max(1, Math.ceil(Number(meta.total || 0) / SUPPORT_TICKETS_PAGE_SIZE)),
            total: meta.total,
            label: 'ticket',
            onPrev: () => setPage((n) => n - 1),
            onNext: () => setPage((n) => n + 1),
          }}
        >
          <div className="wal-list ev-stagger">
          {tickets.map((item) => (
            <button type="button" className="hist-item" key={item.id} onClick={() => setOpenId(item.id)}>
              <span className="hist-item-main">
                <strong>{item.title}</strong>
                <small>{formatDateTime(item.created_at)}</small>
              </span>
              <StatusBadge domain="ticket" status={item.status} />
            </button>
            ))}
          </div>
        </ListShell>
      </section>
      {openId && <TicketDetail ticketId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function IncidentTab({ rentals, onOpenTickets, initialRentalId = '' }) {
  return (
    <section className="wal-card">
      <h2>Báo cáo sự cố qua ticket</h2>
      <p className="wal-alert">Backend không có endpoint cho khách tạo hồ sơ sự cố trực tiếp. Báo cáo được gửi dưới dạng ticket kèm ảnh; nhân viên STAFF/MANAGER sẽ tiếp nhận.</p>
      <TicketForm mode="incident" rentals={rentals} initialRentalId={initialRentalId} />
      <button type="button" className="rent-secondary" onClick={onOpenTickets}>Xem ticket của tôi</button>
      {!rentals.length && <p className="wal-hint">Chưa có chuyến để báo cáo. <Link to="/app/history">Xem lịch sử chuyến</Link></p>}
    </section>
  );
}

export default function SupportPage() {
  const [searchParams] = useSearchParams();
  const presetVehicleId = searchParams.get('vehicleId');
  const presetRentalId = searchParams.get('rentalId');
  const [tab, setTab] = useState(presetVehicleId || presetRentalId ? 'incident' : 'chat');
  // Rentals only feed the create-ticket forms; a failed load just leaves them empty.
  const rentalsQuery = useRentals();
  const rentals = rentalsQuery.data ?? [];
  const initialRentalId = presetRentalId
    || rentals.find((item) => presetVehicleId && String(item.vehicle_id) === String(presetVehicleId))?.id
    || '';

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
      {tab === 'tickets' && <div key="tickets" className="ev-enter"><TicketsTab rentals={rentals} initialRentalId={initialRentalId} /></div>}
      {tab === 'incident' && <div key="incident" className="ev-enter"><IncidentTab rentals={rentals} initialRentalId={initialRentalId} onOpenTickets={() => setTab('tickets')} /></div>}
    </div>
  );
}
