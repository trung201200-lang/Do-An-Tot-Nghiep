import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../api';
import { Alert, Button, LoadingState } from '../ui';
import '../../styles/notifications.css';
const labels = { EMPLOYEE_REWORK:'Nhân viên báo vẫn còn lỗi', ADMIN_REWORK:'Yêu cầu xử lý lại', ASSIGNMENT:'Bạn được phân công xử lý' };
export default function Notifications({ token, user, onUnauthorized, onOpenTicket }) {
  const [open,setOpen]=useState(false),[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false);
  const trigger=useRef(null),locked=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    let active=true,controller;
    async function load(){
      controller?.abort();controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);
      setLoading(true);
      try{
        const result=await apiRequest('/notifications?limit=20',{token,signal:controller.signal});
        if(!Array.isArray(result.notifications)||!Number.isInteger(result.unreadCount)||result.unreadCount<0)throw new Error('Dữ liệu thông báo chưa hợp lệ.');
        if(active){setData(result);setError('');}
      }catch(failure){if(active){if(failure.status===401)onUnauthorized('Phiên đăng nhập đã hết hạn.');else{setData(null);setError('Chưa tải được thông báo. Vui lòng thử lại.');}}}
      finally{clearTimeout(timer);if(active)setLoading(false);}
    }
    load();const timer=setInterval(load,30000);
    return()=>{active=false;clearInterval(timer);controller?.abort();};
  },[token,user.id,user.role,refresh]);
  useEffect(()=>{if(!open)return;const escape=e=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus();}};document.addEventListener('keydown',escape);return()=>document.removeEventListener('keydown',escape);},[open]);
  async function select(item){
    if(locked.current)return;locked.current=true;setBusy(true);
    try{await apiRequest(`/notifications/${item.id}/read`,{token,method:'PATCH',body:{}});if(!mounted.current)return;setOpen(false);setRefresh(v=>v+1);onOpenTicket(item.ticket_id);}
    catch(failure){if(mounted.current){if(failure.status===401)onUnauthorized(failure.message);else setError('Chưa mở được thông báo. Vui lòng thử lại.');}}
    finally{locked.current=false;if(mounted.current)setBusy(false);}
  }
  return <div className="notifications">
    <Button ref={trigger} variant="secondary" aria-controls="notification-panel" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>Thông báo{data?.unreadCount>0?` (${data.unreadCount})`:''}</Button>
    {open&&<section id="notification-panel" className="notification-panel" aria-label="Thông báo của tôi">
      <div className="notification-heading"><h2>Thông báo</h2><Button variant="secondary" disabled={loading||busy} onClick={()=>setRefresh(v=>v+1)}>Làm mới</Button></div>
      {loading&&<LoadingState message="Đang tải thông báo…"/>}{error&&<Alert>{error}</Alert>}
      {data&&!error&&<><p className="ticket-muted">Tối đa 20 thông báo mới nhất · {data.unreadCount} chưa đọc</p>
        {!data.notifications.length?<p>Chưa có thông báo.</p>:<ul>{data.notifications.map(item=><li key={item.id}>
          <button className={`notification-item ${item.read_at?'':'is-unread'}`} disabled={busy} data-notification-id={item.id} onClick={()=>select(item)}>
            <strong>{item.ticket_code} · {labels[item.type]||'Cập nhật yêu cầu'}</strong><span>{item.ticket_title}</span><small>{item.read_at?'Đã đọc':'Chưa đọc'}</small>
          </button></li>)}</ul>}</>}
    </section>}
  </div>;
}
