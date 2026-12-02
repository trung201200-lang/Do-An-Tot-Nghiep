import React, { useRef, useState } from 'react';
import { apiRequest } from '../api';
import { Alert, Button, LoadingState } from '../components/ui';
import { roleNames } from '../components/layout/AppShell';
import useDashboardSource from '../components/dashboard/useDashboardSource';
import { readTickets } from '../components/dashboard/dashboardData';
import '../styles/profile.css';

export default function ProfilePage({user,token,onUnauthorized,onChanged,onLogout}) {
  const [name,setName]=useState(user.name), [busy,setBusy]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const pending=useRef(false);
  const tickets=useDashboardSource({path:'/tickets',read:readTickets,token,user,onUnauthorized});
  const own=tickets.rows?.filter(t=>user.role==='EMPLOYEE'||t.assigned_to===user.id)||[];
  async function save(event) {
    event.preventDefault(); if(pending.current)return;
    setNotice('');setError('');
    if(!name.trim()||Array.from(name.trim()).length>100||/[\u0000-\u001f\u007f]/.test(name)){setError('Tên hiển thị phải có từ 1 đến 100 ký tự hợp lệ.');return;}
    pending.current=true;setBusy(true);
    try{const data=await apiRequest('/auth/me',{token,method:'PATCH',body:{name:name.trim()}});onChanged(data.user);setName(data.user.name);setNotice('Đã cập nhật tên hiển thị.');}
    catch(failure){if(failure.status===401)onUnauthorized(failure.message);else setError(failure.message);}
    finally{pending.current=false;setBusy(false);}
  }
  return <section className="profile-page" aria-label="Hồ sơ cá nhân"><div className="profile-card"><h2>Thông tin tài khoản</h2><p>Email, vai trò và trạng thái do hệ thống quản lý.</p><dl><dt>Email</dt><dd>{user.email}</dd><dt>Vai trò</dt><dd>{roleNames[user.role]}</dd><dt>Trạng thái</dt><dd>{user.status==='ACTIVE'?'Đang hoạt động':user.status==='INACTIVE'?'Đã vô hiệu hóa':'Chưa có dữ liệu'}</dd></dl>
    <form onSubmit={save} noValidate><label htmlFor="profile-name">Tên hiển thị</label><input id="profile-name" value={name} disabled={busy} aria-invalid={Boolean(error)} aria-describedby="profile-name-error" onChange={e=>{setName(e.target.value);setError('');}}/>{error&&<p id="profile-name-error" role="alert">{error}</p>}<Button type="submit" disabled={busy||name.trim()===user.name}>{busy?'Đang lưu…':'Lưu tên hiển thị'}</Button></form>{notice&&<Alert tone="info">{notice}</Alert>}<Button variant="secondary" onClick={onLogout}>Đăng xuất tài khoản</Button></div>
    <div className="profile-card"><h2>Thống kê cá nhân</h2><p>{user.role==='EMPLOYEE'?'Yêu cầu do bạn tạo.':'Ticket hiện được phân công cho bạn; không phải chỉ số hiệu suất.'}</p>{tickets.status==='loading'?<LoadingState/>:tickets.status==='error'?<><Alert>{tickets.error}</Alert><Button onClick={tickets.retry}>Thử lại</Button></>:<dl className="profile-stats"><dt>Tổng Ticket</dt><dd>{own.length}</dd><dt>Đang xử lý</dt><dd>{own.filter(t=>t.status==='IN_PROGRESS').length}</dd><dt>Chờ xác nhận</dt><dd>{own.filter(t=>t.status==='RESOLVED').length}</dd><dt>Đã đóng</dt><dd>{own.filter(t=>t.status==='CLOSED').length}</dd></dl>}</div></section>;
}
