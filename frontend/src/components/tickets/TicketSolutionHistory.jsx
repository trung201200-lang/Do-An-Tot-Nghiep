import React from 'react';
const date=value=>value&&!Number.isNaN(Date.parse(value))?new Date(value).toLocaleString('vi-VN'):'Chưa xác định';
export default function TicketSolutionHistory({solutions}){
  return <section className="ticket-panel ticket-solutions" aria-label="Lịch sử phiên bản giải pháp"><h4>Lịch sử giải pháp</h4>
    {!solutions?.length?<p>Chưa có phiên bản giải pháp được ghi nhận.</p>:<ol>{solutions.map((s,index)=><li key={s.id}><details open={index===0}><summary>{index===0?'Phiên bản mới nhất':'Xem phiên bản trước'} · {s.source==='LEGACY_SNAPSHOT'?'Dữ liệu cũ':`#${s.version}`}</summary>
      <h5>{s.source==='LEGACY_SNAPSHOT'?'Bản lưu dữ liệu cũ':`Giải pháp phiên bản ${s.version}`}</h5>
      <p className="ticket-muted">{s.source==='LEGACY_SNAPSHOT'?'Chưa xác định tác giả và thời gian viết.':`${s.author_name||'Chưa xác định tác giả'} · ${date(s.authored_at)}`}</p>
      <p className="multiline">{s.content}</p>
      {s.feedback_type&&<div className="ticket-solution-feedback"><strong>{s.feedback_type==='ADMIN_REWORK'?'Yêu cầu xử lý lại nội bộ':s.feedback_type==='REWORK'?'Nhân viên báo còn lỗi':'Nhân viên xác nhận đã khắc phục'}</strong>
        <p className="ticket-muted">{s.feedback_author} · {date(s.feedback_at)}</p>{s.feedback_reason&&<p className="multiline">{s.feedback_reason}</p>}</div>}
    </details></li>)}</ol>}
  </section>;
}
