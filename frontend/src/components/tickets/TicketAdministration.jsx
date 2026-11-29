import React,{useEffect,useRef,useState} from 'react';
import {apiRequest} from '../../api';
import {Alert,Button,LoadingState} from '../ui';
import ConfirmDialog from '../ui/ConfirmDialog';
export default function TicketAdministration({ticket,token,onUnauthorized,busy,onAssign,onRework}){
  const [assignees,setAssignees]=useState(null),[loadError,setLoadError]=useState(''),[reload,setReload]=useState(0),[assignee,setAssignee]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState(''),[intent,setIntent]=useState(null);
  const locked=useRef(false),reasonRef=useRef(null);
  useEffect(()=>{let active=true;const c=new AbortController();setLoadError('');setAssignees(null);
    apiRequest('/tickets/assignees',{token,signal:c.signal}).then(data=>{if(!Array.isArray(data.assignees))throw new Error();if(active)setAssignees(data.assignees);})
      .catch(e=>{if(active){if(e.status===401)onUnauthorized(e.message);else setLoadError('Chưa tải được danh sách IT.');}});
    return()=>{active=false;c.abort();};
  },[token,ticket.id,reload]);
  function prepareRework(e){e.preventDefault();if(busy)return;if(!reason.trim()||reason.trim().length>4000){setError('Vui lòng nhập lý do nội bộ, tối đa 4000 ký tự.');reasonRef.current?.focus();return;}setError('');setIntent('rework');}
  async function submit(){if(busy||locked.current)return;locked.current=true;const action=intent;setIntent(null);try{const ok=action==='assign'?await onAssign(Number(assignee)):await onRework(reason.trim());if(ok){setReason('');setAssignee('');}}finally{locked.current=false;}}
  return <section className="ticket-panel ticket-administration" aria-label="Quản lý Ticket của ADMIN">
    <h4>Phân công nhân viên IT</h4>
    {loadError?<Alert>{loadError}<Button variant="secondary" onClick={()=>setReload(v=>v+1)}>Thử lại danh sách IT</Button></Alert>:assignees===null?<LoadingState message="Đang tải danh sách IT…"/>:
      !assignees.length?<p>Chưa có IT đang hoạt động để phân công.</p>:<form onSubmit={e=>{e.preventDefault();if(!busy&&assignee)setIntent('assign');}}>
        <label htmlFor="ticket-assignee">IT đang hoạt động</label><select id="ticket-assignee" disabled={busy} value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Chọn người phụ trách…</option>{assignees.map(it=><option key={it.id} value={it.id}>{it.name} — {it.email}</option>)}</select>
        <p className="ticket-field-hint">Phân công giữ nguyên trạng thái, giải pháp và mức ưu tiên.</p><Button type="submit" disabled={busy||!assignee||Number(assignee)===ticket.assigned_to}>Xác nhận phân công</Button>
      </form>}
    {ticket.status==='RESOLVED'&&ticket.current_resolution?.id&&<form noValidate onSubmit={prepareRework}>
      <h4>Yêu cầu IT xử lý lại</h4><label htmlFor="ticket-admin-reason">Lý do nội bộ <span aria-hidden="true">*</span></label>
      <textarea id="ticket-admin-reason" ref={reasonRef} rows={5} maxLength={4000} required disabled={busy} value={reason} aria-invalid={Boolean(error)} aria-describedby="ticket-admin-hint ticket-admin-error" onChange={e=>{setReason(e.target.value);setError('');}}/>
      <p id="ticket-admin-hint" className="ticket-field-hint">Chỉ IT và ADMIN được xem lý do này.</p>{error&&<p id="ticket-admin-error" className="ticket-field-error" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Yêu cầu xử lý lại</Button>
    </form>}
    {intent&&<ConfirmDialog title={intent==='assign'?'Xác nhận phân công IT?':'Yêu cầu IT xử lý lại?'} description={intent==='assign'?'Người phụ trách sẽ được cập nhật. IT cũ không còn quyền gửi giải pháp cho yêu cầu này.':'Ticket sẽ chuyển về Đang xử lý. Giải pháp cũ được giữ nguyên và lý do chỉ được chia sẻ nội bộ.'} confirmLabel={intent==='assign'?'Đồng ý phân công':'Gửi yêu cầu xử lý lại'} onConfirm={submit} onCancel={()=>setIntent(null)}/>}
  </section>;
}
