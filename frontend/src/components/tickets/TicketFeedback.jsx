import React, { useRef, useState } from 'react';
import { Alert, Button } from '../ui';
import ConfirmDialog from '../ui/ConfirmDialog';

export default function TicketFeedback({ ticket, busy, onRespond }) {
  const [reworking, setReworking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [intent, setIntent] = useState(null);
  const sending = useRef(false), reasonInput = useRef(null);
  if (!ticket.current_resolution?.id) return <Alert tone="info">Chưa có phiên bản giải pháp IT để xác nhận. Vui lòng liên hệ bộ phận IT.</Alert>;
  function prepare(event) {
    event.preventDefault();
    if (busy || sending.current) return;
    if (!reason.trim() || reason.trim().length > 4000) {
      setError('Vui lòng nhập lý do vẫn còn lỗi, tối đa 4000 ký tự.'); reasonInput.current?.focus(); return;
    }
    setError(''); setIntent('rework');
  }
  async function submit() {
    if (busy || sending.current) return;
    sending.current = true;
    const action = intent; setIntent(null);
    try { await onRespond(action, reason.trim()); } finally { sending.current = false; }
  }
  return <section className="ticket-panel ticket-feedback" aria-label="Xác nhận kết quả hỗ trợ" aria-busy={busy}>
    <h4>Xác nhận kết quả hỗ trợ</h4>
    <p>Hãy kiểm tra thực tế sau khi làm theo giải pháp của IT. Bạn đang xem phiên bản {ticket.current_resolution.version}.</p>
    <div className="actions">
      <Button disabled={busy} onClick={() => setIntent('confirm')}>Đã khắc phục</Button>
      <Button variant="secondary" disabled={busy} onClick={() => { setReworking(true); requestAnimationFrame(() => reasonInput.current?.focus()); }}>Vẫn còn lỗi</Button>
    </div>
    {reworking && <form noValidate onSubmit={prepare}>
      <label htmlFor="ticket-rework-reason">Lý do vẫn còn lỗi <span aria-hidden="true">*</span></label>
      <textarea ref={reasonInput} id="ticket-rework-reason" rows={5} required maxLength={4000} value={reason} disabled={busy}
        aria-invalid={Boolean(error)} aria-describedby="ticket-rework-hint ticket-rework-error"
        onChange={event => { setReason(event.target.value); setError(''); }} />
      <p id="ticket-rework-hint" className="ticket-field-hint">Mô tả lỗi còn gặp để IT tiếp tục xử lý. {reason.length}/4000 ký tự.</p>
      {error && <p id="ticket-rework-error" className="ticket-field-error" role="alert">{error}</p>}
      <div className="actions"><Button type="submit" disabled={busy}>Gửi phản hồi</Button><Button variant="secondary" disabled={busy} onClick={() => setReworking(false)}>Hủy phản hồi</Button></div>
    </form>}
    {intent && <ConfirmDialog title={intent === 'confirm' ? 'Xác nhận đã khắc phục?' : 'Gửi yêu cầu xử lý lại?'}
      description={intent === 'confirm' ? 'Yêu cầu sẽ được đóng sau khi bạn xác nhận. Hãy chắc chắn sự cố đã được khắc phục.' : 'Phản hồi sẽ được gửi kèm lý do bạn vừa nhập. IT phụ trách sẽ tiếp tục xử lý.'}
      confirmLabel={intent === 'confirm' ? 'Xác nhận hoàn tất' : 'Xác nhận gửi phản hồi'} onCancel={() => setIntent(null)} onConfirm={submit} />}
  </section>;
}
