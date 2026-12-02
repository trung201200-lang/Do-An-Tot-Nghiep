import React, { useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Alert } from '../ui';
import TicketFeedback from './TicketFeedback';
import TicketSolutionHistory from './TicketSolutionHistory';
import {compareWorkTickets,needsRework,quickFilters,matchesQuick} from './ticketOrder';

const priorities = { LOW: 'Thấp', MEDIUM: 'Trung bình', HIGH: 'Cao' };
const statuses = { NEW: 'Mới', RECEIVED: 'Đã tiếp nhận', IN_PROGRESS: 'Đang xử lý', RESOLVED: 'Đã giải quyết', CLOSED: 'Đã đóng' };
const employeeStatuses = { ...statuses, NEW: 'Đã gửi yêu cầu', RESOLVED: 'Đã xử lý — Vui lòng xác nhận', CLOSED: 'Đã khắc phục — Hoàn tất' };
const date = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleString('vi-VN') : 'Chưa có thông tin';
const Status = ({ value, employee }) => <Badge tone={`status-${value}`}>{(employee ? employeeStatuses : statuses)[value] || value}</Badge>;
const Priority = ({ value }) => <Badge tone={`priority-${value}`}>{priorities[value] || value}</Badge>;

export function TicketList({ tickets, user, employee, busy, filters, onFilter, onOpen }) {
  const [view, setView] = useState('list');
  const query = filters.search.trim().toLocaleLowerCase('vi');
  const filtered = tickets.filter(ticket => matchesQuick(ticket, filters.quick, user) && (!filters.assignee || String(ticket.assigned_to) === filters.assignee) && (!filters.openOnly || ticket.status !== 'CLOSED') && (!query || `${ticket.code} ${ticket.title}`.toLocaleLowerCase('vi').includes(query)) && (!filters.status || ticket.status === filters.status) && (!filters.priority || ticket.priority === filters.priority));
  if(!employee)filtered.sort(compareWorkTickets);
  const activeFilters = Boolean(filters.assignee || filters.openOnly || filters.search || filters.status || filters.priority || (filters.quick && filters.quick !== "all"));
  const clear = () => onFilter({ search: '', status: '', priority: '', quick: 'all' });
  const open = ticket => <Button variant="secondary" className="link-button" data-open-ticket={ticket.id} disabled={busy} onClick={() => onOpen(ticket.id)} aria-label={`Xem yêu cầu ${ticket.code}`}>{ticket.code}</Button>;
  return <>
    <div className="ticket-view-switch" role="group" aria-label="Chế độ hiển thị"><Button variant={view==='list'?'primary':'secondary'} aria-pressed={view==='list'} onClick={()=>setView('list')}>Danh sách</Button><Button variant={view==='board'?'primary':'secondary'} aria-pressed={view==='board'} onClick={()=>setView('board')}>Kanban</Button></div>
    <div className="ticket-quick-filters" role="group" aria-label="Lọc nhanh yêu cầu">{quickFilters(user).map(([key,label])=><Button key={key} variant={(filters.quick||'all')===key?'primary':'secondary'} aria-pressed={(filters.quick||'all')===key} onClick={()=>onFilter({...filters,quick:key})}>{label}<span className="quick-count">{tickets.filter(t=>matchesQuick(t,key,user)).length}</span></Button>)}</div>
    <div className="ticket-filters" role="search" aria-label="Tìm và lọc yêu cầu">
      <div className="ticket-search"><label htmlFor="ticket-search">Tìm kiếm yêu cầu</label><input id="ticket-search" type="search" placeholder="Nhập mã hoặc tiêu đề…" value={filters.search} onChange={e => onFilter({ ...filters, search: e.target.value })} /></div>
      <div><label htmlFor="ticket-status-filter">Trạng thái</label><select id="ticket-status-filter" value={filters.status} onChange={e => onFilter({ ...filters, status: e.target.value })}><option value="">Tất cả trạng thái</option>{Object.entries(employee ? employeeStatuses : statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div><label htmlFor="ticket-priority-filter">Mức ưu tiên</label><select id="ticket-priority-filter" value={filters.priority} onChange={e => onFilter({ ...filters, priority: e.target.value })}><option value="">Tất cả mức ưu tiên</option>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      {activeFilters && <Button variant="secondary" onClick={clear}>Xóa bộ lọc</Button>}
    </div>
    <p className="ticket-result-count" role="status" aria-live="polite">Hiển thị <strong>{filtered.length}</strong> / {tickets.length} yêu cầu</p>
    {!tickets.length ? <EmptyState icon="ticket" title="Chưa có yêu cầu hỗ trợ" description={employee ? 'Khi cần bộ phận IT hỗ trợ, hãy chọn “Tạo yêu cầu” ở phía trên.' : 'Các yêu cầu hỗ trợ sẽ xuất hiện tại đây khi nhân viên gửi sự cố.'} /> : !filtered.length ?
      <EmptyState icon="ticket" title="Không tìm thấy yêu cầu phù hợp" description="Thử một mã, tiêu đề khác hoặc xóa bộ lọc."><Button variant="secondary" onClick={clear}>Xóa bộ lọc</Button></EmptyState> : view === 'board' ? <div className="ticket-board" role="region" aria-label="Kanban Ticket" tabIndex={0}>{Object.entries({...statuses,RESOLVED:'Chờ xác nhận'}).map(([status,label])=><section className="kanban-column" key={status} data-kanban-status={status}><h3>{label} <Badge>{filtered.filter(t=>t.status===status).length}</Badge></h3><ul>{filtered.filter(t=>t.status===status).map(ticket=><li key={ticket.id} className="kanban-card">{open(ticket)}<h4>{ticket.title}</h4><Priority value={ticket.priority}/>{needsRework(ticket)&&<Badge tone="priority-HIGH">Cần xử lý lại</Badge>}<p>{ticket.assignee_name||'Chưa phân công'}</p><p className="ticket-date">{date(ticket.created_at)}</p></li>)}</ul>{!filtered.some(t=>t.status===status)&&<p className="ticket-muted">Không có yêu cầu</p>}</section>)}</div> : <>
        <div className="table-scroll ticket-table" role="region" aria-label="Bảng yêu cầu hỗ trợ, có thể cuộn ngang" tabIndex={0}><table>
          <caption>Danh sách yêu cầu hỗ trợ</caption>
          <thead><tr><th scope="col">Mã yêu cầu</th><th scope="col">Tiêu đề</th>{!employee && <th scope="col">Người tạo</th>}<th scope="col">Mức ưu tiên</th><th scope="col">Trạng thái</th>{!employee && <th scope="col">Người phụ trách</th>}<th scope="col">Ngày tạo</th></tr></thead>
          <tbody>{filtered.map(ticket => <tr key={ticket.id}>
            <td>{open(ticket)}</td><td className="ticket-table__title">{ticket.title}{!employee&&needsRework(ticket)&&<Badge tone="priority-HIGH">Cần xử lý lại</Badge>}</td>{!employee && <td>{ticket.creator_name}</td>}
            <td><Priority value={ticket.priority} /></td><td><Status value={ticket.status} employee={employee} /></td>{!employee && <td>{ticket.assignee_name || 'Chưa tiếp nhận'}</td>}<td className="ticket-date">{date(ticket.created_at)}</td>
          </tr>)}</tbody>
        </table></div>
        <ul className="ticket-mobile-list" aria-label="Danh sách yêu cầu hỗ trợ">{filtered.map(ticket => <li key={ticket.id}>
          <div className="ticket-card__top">{open(ticket)}<Status value={ticket.status} employee={employee} /></div>
          <h3>{ticket.title}</h3>{!employee&&needsRework(ticket)&&<Badge tone="priority-HIGH">Cần xử lý lại</Badge>}<div className="ticket-card__priority">Mức ưu tiên <Priority value={ticket.priority} /></div>
          {!employee && <dl><dt>Người tạo</dt><dd>{ticket.creator_name}</dd><dt>Người phụ trách</dt><dd>{ticket.assignee_name || 'Chưa tiếp nhận'}</dd></dl>}
          <p className="ticket-date">Tạo lúc {date(ticket.created_at)}</p>
        </li>)}</ul>
      </>}
  </>;
}

function FieldError({ id, children }) { return children ? <p id={id} className="ticket-field-error" role="alert">{children}</p> : null; }
function validateText(value, max, label) { return !value.trim() ? `Vui lòng nhập ${label}.` : value.trim().length > max ? `${label} không được vượt quá ${max} ký tự.` : ''; }
function focusInvalid(errors) { requestAnimationFrame(() => document.getElementById(Object.keys(errors).find(key => errors[key]))?.focus()); }

export function TicketForm({ busy, onSubmit, onCancel, initialValues }) {
  const [title, setTitle] = useState(initialValues?.title || '');
  const [description, setDescription] = useState(initialValues?.description || '');
  const [errors, setErrors] = useState({});
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const next = { 'ticket-title': validateText(title, 255, 'tiêu đề'), 'ticket-description': validateText(description, 4000, 'mô tả sự cố') };
    setErrors(next);
    if (Object.values(next).some(Boolean)) { focusInvalid(next); return; }
    onSubmit({ title: title.trim(), description: description.trim() });
  }
  return <div className="ticket-create-layout">
    <form noValidate onSubmit={submit} className="ticket-form">
      <div className="ticket-panel-heading"><h3>Thông tin sự cố</h3><p>Các trường có dấu * là bắt buộc.</p></div>
      {initialValues && <Alert tone="info">Câu hỏi từ Trợ lý AI đã được điền sẵn. Hãy kiểm tra tiêu đề và mô tả trước khi gửi yêu cầu.</Alert>}
      <label htmlFor="ticket-title">Tiêu đề <span aria-hidden="true">*</span></label>
      <input id="ticket-title" placeholder="Ví dụ: Máy tính không kết nối được Wi-Fi" value={title} required maxLength={255} disabled={busy} aria-invalid={Boolean(errors['ticket-title'])} aria-describedby="ticket-title-hint ticket-title-error" onChange={e => { setTitle(e.target.value); setErrors(previous => ({ ...previous, 'ticket-title': '' })); }} />
      <p id="ticket-title-hint" className="ticket-field-hint">Tóm tắt ngắn gọn vấn đề. {title.length}/255 ký tự</p>
      <FieldError id="ticket-title-error">{errors['ticket-title']}</FieldError>
      <label htmlFor="ticket-description">Mô tả sự cố <span aria-hidden="true">*</span></label>
      <textarea id="ticket-description" placeholder="Bạn gặp lỗi gì, từ khi nào và đã thử xử lý như thế nào?" rows={8} value={description} required maxLength={4000} disabled={busy} aria-invalid={Boolean(errors['ticket-description'])} aria-describedby="ticket-description-hint ticket-description-error" onChange={e => { setDescription(e.target.value); setErrors(previous => ({ ...previous, 'ticket-description': '' })); }} />
      <p id="ticket-description-hint" className="ticket-field-hint">{description.length}/4000 ký tự</p>
      <FieldError id="ticket-description-error">{errors['ticket-description']}</FieldError>
      <div className="actions ticket-form__footer"><Button type="submit" disabled={busy}>Gửi yêu cầu</Button><Button variant="secondary" disabled={busy} onClick={onCancel}>Hủy</Button></div>
    </form>
    <aside className="ticket-create-help"><h3>Để được hỗ trợ hiệu quả</h3><ul><li>Mô tả thiết bị hoặc ứng dụng đang gặp sự cố.</li><li>Ghi lại thông báo lỗi và thời điểm xảy ra.</li><li>Cho biết các bước bạn đã thử.</li></ul><p>Không gửi mật khẩu, mã xác thực hoặc thông tin bí mật trong yêu cầu.</p><p>Bộ phận IT sẽ tiếp nhận và xác định mức ưu tiên của yêu cầu.</p></aside>
  </div>;
}

export function TicketDetail({ ticket, user, employee, isOwner, onRespond, busy, canManage, canAccept, canProcess, canPrioritize, onChange, refreshRequired, adminTools }) {
  const [priority, setPriority] = useState(ticket.priority);
  const [solution, setSolution] = useState('');
  const [solutionError, setSolutionError] = useState('');
  useEffect(() => { setPriority(ticket.priority); setSolution(''); setSolutionError(''); }, [ticket]);
  const rework = needsRework(ticket);
  const nextStep = ticket.status==='CLOSED' ? 'Yêu cầu đã hoàn tất. Bạn có thể xem lại giải pháp và lịch sử.' : ticket.status==='RESOLVED' ? (isOwner ? 'Kiểm tra giải pháp của IT, sau đó chọn Đã khắc phục hoặc Vẫn còn lỗi.' : 'Chờ chủ yêu cầu kiểm tra và xác nhận kết quả.') : ticket.status==='NEW' ? (canAccept ? 'Bạn có thể tiếp nhận yêu cầu để bắt đầu hỗ trợ.' : user.role==='ADMIN' ? 'Kiểm tra người phụ trách và phân công IT phù hợp.' : 'Yêu cầu đang chờ IT tiếp nhận.') : canProcess ? (ticket.status==='RECEIVED' ? 'Chọn Bắt đầu xử lý khi bạn sẵn sàng.' : 'Kiểm tra sự cố và ghi giải pháp trước khi chuyển sang Đã giải quyết.') : user.role==='ADMIN' ? 'Theo dõi tiến độ và người phụ trách; giải pháp do IT được phân công cung cấp.' : 'IT đang xử lý yêu cầu. Bạn sẽ xác nhận kết quả sau khi có giải pháp.';
  const hasActions = canPrioritize || (canAccept && ticket.status === 'NEW') || (canProcess && ['RECEIVED', 'IN_PROGRESS', 'RESOLVED'].includes(ticket.status));
  function resolve(event) {
    event.preventDefault();
    if (busy) return;
    const error = validateText(solution, 4000, 'giải pháp xử lý');
    setSolutionError(error);
    if (error) { focusInvalid({ 'ticket-solution': error }); return; }
    onChange('status', { status: 'RESOLVED', solution: solution.trim() });
  }
  return <article className="ticket-detail" aria-label="Chi tiết Ticket">
    <div className="ticket-detail__summary"><div className="ticket-badges"><Status value={ticket.status} employee={employee} /><Priority value={ticket.priority} /></div><h3>{ticket.title}</h3><p className="ticket-date">Tạo lúc {date(ticket.created_at)} · Cập nhật {date(ticket.updated_at)}</p></div>
    <nav className="ticket-progress" aria-label="Trạng thái quy trình"><ol>{Object.entries(statuses).map(([key,label],i)=><li key={key} aria-current={ticket.status===key?'step':undefined} className={ticket.status===key?'is-current':''}><span>{i+1}</span>{label}</li>)}</ol><p>Trạng thái hiện tại được tô nổi bật; đây không phải lịch sử các bước đã thực hiện.</p></nav>
    <section className={`ticket-next-step ${rework?'ticket-next-step--rework':''}`} aria-label="Bước tiếp theo"><h4>{rework?'Yêu cầu đang được xử lý lại':'Bước tiếp theo'}</h4><p>{nextStep}</p>{rework&&<p>Ticket đã quay về Đang xử lý. Các phiên bản giải pháp trước vẫn được bảo toàn.</p>}</section>
    {refreshRequired && <Alert tone="info">Vui lòng làm mới chi tiết để kiểm tra trạng thái mới nhất trước khi thao tác tiếp.</Alert>}
    <div className="ticket-detail__layout"><div className="ticket-detail__main">
      <section className="ticket-panel"><h4>Mô tả sự cố</h4><p className="multiline">{ticket.description}</p></section>
      <section className="ticket-panel"><h4>{ticket.status==='IN_PROGRESS' ? 'Giải pháp đã ghi nhận trước đó' : 'Giải pháp xử lý'}</h4>{ticket.status==='IN_PROGRESS'&&ticket.solution&&<p className="ticket-muted">Yêu cầu vẫn đang xử lý; nội dung dưới đây không phải xác nhận đã khắc phục.</p>}<p className={`multiline ${ticket.solution ? '' : 'ticket-muted'}`}>{ticket.current_resolution?.content || ticket.solution || 'Chưa có giải pháp được ghi nhận.'}</p></section>
      {isOwner && ticket.status === 'RESOLVED' && <TicketFeedback key={`${ticket.id}:${ticket.current_resolution?.id}`} ticket={ticket} busy={busy} onRespond={onRespond} />}
      {canManage&&<TicketSolutionHistory solutions={ticket.solutions}/>}
      <details className="ticket-panel ticket-history" aria-label="Lịch sử xử lý" open={ticket.history?.length<=5}><summary>Lịch sử xử lý ({ticket.history?.length||0} sự kiện)</summary>
        {ticket.history?.length ? <ol className="ticket-timeline">{ticket.history.map(entry => <li key={entry.id}>
          <strong>{entry.assignment_id?`Phân công: ${entry.previous_assignee||'Chưa phân công'} → ${entry.new_assignee}`:<>{entry.old_status ? `${statuses[entry.old_status] || entry.old_status} → ` : ''}{statuses[entry.new_status] || entry.new_status}</>}</strong>
          <div className="ticket-timeline__meta">{entry.actor_name || 'Chưa có thông tin người xử lý'}<span>{date(entry.created_at)}</span></div>
          {entry.note && <p className="multiline">{entry.note}</p>}
          {entry.feedback_reason && <p className="multiline">{entry.feedback_type==='ADMIN_REWORK'?'Lý do xử lý lại nội bộ':'Phản hồi của nhân viên'}: {entry.feedback_reason}</p>}
        </li>)}</ol> : <p className="ticket-muted">Chưa có lịch sử xử lý được cung cấp.</p>}
      </details>
    </div><aside className="ticket-detail__aside">
      <section className="ticket-panel"><h4>Thông tin yêu cầu</h4><dl className="ticket-metadata"><dt>Mã yêu cầu</dt><dd>{ticket.code}</dd><dt>Người tạo</dt><dd>{ticket.creator_name || 'Chưa có thông tin'}</dd><dt>Người phụ trách</dt><dd>{ticket.assignee_name || 'Chưa tiếp nhận'}</dd><dt>Trạng thái</dt><dd><Status value={ticket.status} employee={employee} /></dd><dt>Mức ưu tiên</dt><dd><Priority value={ticket.priority} /></dd></dl></section>
      {hasActions && <section className="ticket-panel ticket-processing"><h4>Xử lý yêu cầu</h4>
        {refreshRequired && <Alert tone="info">Thay đổi đã được lưu. Vui lòng làm mới chi tiết trước khi thao tác tiếp.</Alert>}
        {canPrioritize && <form onSubmit={e => { e.preventDefault(); if (!busy && priority !== ticket.priority) onChange('priority', { priority }); }}>
          <label htmlFor="ticket-priority">Mức ưu tiên</label><select id="ticket-priority" value={priority} disabled={busy} onChange={e => setPriority(e.target.value)}>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><Button type="submit" variant="secondary" disabled={busy || priority === ticket.priority}>Lưu độ ưu tiên</Button>
        </form>}
        {canAccept && ticket.status === 'NEW' && <div className="ticket-action-group"><p>Tiếp nhận yêu cầu để trở thành người phụ trách.</p><Button disabled={busy} onClick={() => onChange('accept', {})}>Tiếp nhận</Button></div>}
        {canProcess && ticket.status === 'RECEIVED' && <div className="ticket-action-group"><Button disabled={busy} onClick={() => onChange('status', { status: 'IN_PROGRESS' })}>Bắt đầu xử lý</Button></div>}
        {canProcess && ticket.status === 'IN_PROGRESS' && <form noValidate onSubmit={resolve}>
          <label htmlFor="ticket-solution">Giải pháp xử lý <span aria-hidden="true">*</span></label><textarea id="ticket-solution" rows={6} required maxLength={4000} value={solution} disabled={busy} aria-invalid={Boolean(solutionError)} aria-describedby="ticket-solution-hint ticket-solution-error" onChange={e => { setSolution(e.target.value); setSolutionError(''); }} /><p id="ticket-solution-hint" className="ticket-field-hint">{solution.length}/4000 ký tự. Cần có giải pháp để đánh dấu đã giải quyết.</p><FieldError id="ticket-solution-error">{solutionError}</FieldError><Button disabled={busy} type="submit">Đánh dấu đã giải quyết</Button>
        </form>}
        {ticket.status === 'RESOLVED' && <p className="ticket-muted">Đang chờ chủ yêu cầu xác nhận kết quả.</p>}
      </section>}
      {adminTools}
    </aside></div>
  </article>;
}
