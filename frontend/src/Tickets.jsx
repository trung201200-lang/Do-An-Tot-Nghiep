import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api';
import { readTicketList } from './responseData';
import { Alert, Button, EmptyState, LoadingState } from './components/ui';
import { TicketList, TicketForm, TicketDetail } from './components/tickets/TicketViews';
import TicketAdministration from './components/tickets/TicketAdministration';
import './styles/tickets.css';

export default function Tickets({ token, user, onUnauthorized, initialQuestion = '', initialTicketId, initialCreate = false, initialQuick = '', initialFilters = {} }) {
  const [tickets, setTickets] = useState([]);
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState((Boolean(initialQuestion) || initialCreate) && user.role === 'EMPLOYEE');
  const [formInitial, setFormInitial] = useState(() => initialQuestion && user.role === 'EMPLOYEE' ? { title: 'Yêu cầu hỗ trợ từ Trợ lý AI', description: initialQuestion } : undefined);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [listFailed, setListFailed] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState({ search: '', status: '', priority: '', quick: initialQuick, ...initialFilters });
  const heading = useRef(null);
  const lastOpened = useRef(null);
  const requestBusy = useRef(false);
  const feedbackKeys = useRef(new Map()); // Memory only; reuse a key after an uncertain network result.
  const employee = user.role === 'EMPLOYEE';
  const canManage = ['IT', 'ADMIN'].includes(user.role);
  const canProcess = selected && user.role === 'IT' && selected.assigned_to === user.id;
  const canAccept = selected && user.role === 'IT' && (selected.assigned_to === null || selected.assigned_to === user.id);
  const canPrioritize = selected && canManage && selected.status !== 'CLOSED' && (user.role === 'ADMIN' || selected.assigned_to === null || selected.assigned_to === user.id);

  function handleError(failure) {
    if (failure.status === 401) onUnauthorized(failure.message);
    else {
      setError(failure.message);
      if ([403, 404].includes(failure.status)) {
        setSelected(null); setRefreshRequired(false);
        requestAnimationFrame(() => heading.current?.focus());
      }
    }
  }
  function showTicket(ticket) {
    setSelected(ticket); setCreating(false); setRefreshRequired(false);
    setTickets(previous => previous.map(item => item.id === ticket.id ? ticket : item));
  }
  useEffect(() => {
    let active = true;
    setLoading(true); setSelected(null); setCreating((Boolean(initialQuestion) || initialCreate) && user.role === 'EMPLOYEE' && reload === 0); setError(''); setListFailed(false); setNotice('');
    apiRequest('/tickets', { token }).then(data => {
      if (active) setTickets(readTicketList(data));
    }).catch(failure => {
      if (active) { setListFailed(true); handleError(failure); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, user.role, reload]);
  const openedNotification = useRef(false);
  useEffect(()=>{if(initialTicketId&&!loading&&!listFailed&&!openedNotification.current){openedNotification.current=true;openTicket(initialTicketId);}},[initialTicketId,loading,listFailed]);

  // Move keyboard focus when switching screens, without stealing it on refresh.
  useEffect(() => { if (creating || selected) heading.current?.focus(); }, [creating, selected?.id]);
  function back() {
    setFormInitial(undefined);
    setSelected(null); setCreating(false); setError(''); setNotice('');
    requestAnimationFrame(() => {
      const buttons = document.querySelectorAll('[data-open-ticket]');
      const previous = [...buttons].find(button => button.dataset.openTicket === String(lastOpened.current) && button.getClientRects().length);
      (previous || heading.current)?.focus();
    });
  }
  async function perform(work) {
    if (requestBusy.current) return;
    requestBusy.current = true; setBusy(true); setError(''); setNotice('');
    try { await work(); return true; }
    catch (failure) { handleError(failure); return false; }
    finally { requestBusy.current = false; setBusy(false); }
  }
  function openTicket(id) {
    lastOpened.current = id;
    return perform(async () => showTicket((await apiRequest(`/tickets/${id}`, { token })).ticket));
  }
  function exportCsv() {
    return perform(async () => {
      const query = new URLSearchParams(Object.entries(filters).filter(([,value])=>value!=='' && value!==undefined));
      const blob = await apiRequest(`/tickets/export.csv?${query}`, {token,download:true});
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href=url; link.download='tickets.csv'; document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setNotice('Đã tải CSV theo bộ lọc và phạm vi quyền xuất báo cáo.');
    });
  }
  function createTicket(body) {
    return perform(async () => {
      const data = await apiRequest('/tickets', { token, method: 'POST', body });
      setTickets(previous => [data.ticket, ...previous]);
      // A successful POST must not leave a form that can submit a duplicate.
      setCreating(false); lastOpened.current = data.ticket.id;
      setNotice(`Đã tạo yêu cầu ${data.ticket.code}.`);
      showTicket((await apiRequest(`/tickets/${data.ticket.id}`, { token })).ticket);
    });
  }
  function change(action, body) {
    return perform(async () => {
      await apiRequest(`/tickets/${selected.id}/${action}`, { token, method: 'PATCH', body });
      // If the detail refresh fails, require a refresh before another mutation.
      setRefreshRequired(true);
      setNotice('Đã lưu thay đổi.');
      showTicket((await apiRequest(`/tickets/${selected.id}`, { token })).ticket);
    });
  }
  function respond(action, reason) {
    const solutionId = selected.current_resolution?.id;
    const body = { solutionId, ...(action === 'rework' ? { reason } : {}) };
    const signature = JSON.stringify([selected.id, action, body]);
    return perform(async () => {
      if (!feedbackKeys.current.has(signature)) feedbackKeys.current.set(signature, crypto.randomUUID());
      try {
        await apiRequest(`/tickets/${selected.id}/${action}`, { token, method: 'POST', body, idempotencyKey: feedbackKeys.current.get(signature) });
      } catch (failure) {
        if (failure.status === 409) setRefreshRequired(true);
        throw failure;
      }
      setRefreshRequired(true);
      setNotice(action === 'confirm' ? 'Đã xác nhận khắc phục. Yêu cầu đã hoàn tất.' : 'Đã gửi phản hồi để IT tiếp tục xử lý.');
      showTicket((await apiRequest(`/tickets/${selected.id}`, { token })).ticket);
    });
  }
  function manage(action, body) {
    const signature=JSON.stringify([selected.id,action,body]);
    return perform(async()=>{
      if(!feedbackKeys.current.has(signature))feedbackKeys.current.set(signature,crypto.randomUUID());
      try{await apiRequest(`/tickets/${selected.id}/${action}`,{token,method:action==='assignment'?'PATCH':'POST',body,idempotencyKey:feedbackKeys.current.get(signature)});}
      catch(failure){if(failure.status===409)setRefreshRequired(true);throw failure;}
      setRefreshRequired(true);setNotice(action==='assignment'?'Đã cập nhật người phụ trách.':'Đã gửi yêu cầu xử lý lại cho IT.');
      showTicket((await apiRequest(`/tickets/${selected.id}`,{token})).ticket);
    });
  }

  return <section className="tickets ticket-page" aria-label="Yêu cầu hỗ trợ">
    <div className="ticket-page__heading">
      <div>
        {(creating || selected) && <Button variant="secondary" className="ticket-back" disabled={busy} onClick={back}>← Quay lại danh sách</Button>}
        <h2 ref={heading} tabIndex={-1}>{creating ? 'Tạo yêu cầu hỗ trợ' : selected ? `Chi tiết ${selected.code}` : employee ? 'Yêu cầu hỗ trợ của tôi' : 'Quản lý yêu cầu'}</h2>
        <p>{creating ? 'Mô tả sự cố để bộ phận IT có thể hỗ trợ bạn.' : selected ? 'Theo dõi thông tin và tiến trình xử lý yêu cầu.' : employee ? 'Gửi sự cố và theo dõi tiến trình hỗ trợ từ bộ phận IT.' : 'Theo dõi, tiếp nhận và xử lý các yêu cầu hỗ trợ.'}</p>
      </div>
      {!selected && !creating && <div className="actions">
        <Button variant="secondary" disabled={busy || loading || listFailed} onClick={exportCsv}>Xuất CSV</Button>
        <Button variant="secondary" disabled={busy || loading} onClick={() => setReload(value => value + 1)}>Làm mới danh sách</Button>
        {employee && <Button disabled={busy || loading} onClick={() => { setFormInitial(undefined); setCreating(true); setError(''); setNotice(''); }}>Tạo yêu cầu</Button>}
      </div>}
      {selected && <Button variant="secondary" disabled={busy} onClick={() => openTicket(selected.id)}>Làm mới chi tiết</Button>}
    </div>
    {error && <Alert>{error}</Alert>}
    {notice && <Alert tone="info">{notice}</Alert>}
    {!selected && !creating && <p className="ticket-muted">CSV: {employee ? 'chỉ yêu cầu của bạn' : user.role==='IT' ? 'chỉ Ticket bạn phụ trách' : 'toàn bộ kết quả theo bộ lọc'}, tối đa 5.000 dòng. Không bao gồm nội dung xử lý nội bộ.</p>}
    {busy && <LoadingState message="Đang xử lý yêu cầu…" />}
    {creating && employee ? <TicketForm initialValues={formInitial} busy={busy} onSubmit={createTicket} onCancel={back} /> : selected ?
      <TicketDetail user={user} key={selected.id} ticket={selected} employee={employee} isOwner={employee && selected.created_by === user.id} onRespond={respond} busy={busy || refreshRequired} canAccept={canAccept} canManage={canManage} canProcess={canProcess} canPrioritize={canPrioritize} onChange={change} refreshRequired={refreshRequired}
        adminTools={user.role==='ADMIN'&&selected.status!=='CLOSED'?<TicketAdministration ticket={selected} token={token} onUnauthorized={onUnauthorized} busy={busy||refreshRequired}
          onAssign={assigneeId=>manage('assignment',{assigneeId,expectedAssigneeId:selected.assigned_to})}
          onRework={reason=>manage('admin-rework',{solutionId:selected.current_resolution.id,reason})}/>:null}/> :
      loading ? <LoadingState message="Đang tải danh sách yêu cầu…" /> : listFailed ?
        <EmptyState icon="info" title="Chưa thể tải danh sách" description="Hãy thử tải lại để xem các yêu cầu hỗ trợ."><Button disabled={busy} onClick={() => setReload(value => value + 1)}>Thử lại</Button></EmptyState> :
        <TicketList user={user} tickets={tickets} employee={employee} busy={busy} filters={filters} onFilter={setFilters} onOpen={openTicket} />}
  </section>;
}
