import React from 'react';
import { counts, ticketStatuses } from './dashboardData';

const colors = { NEW: '#3b82f6', RECEIVED: '#8b5cf6', IN_PROGRESS: '#d97706', RESOLVED: '#059669', CLOSED: '#64748b', HIGH: '#dc2626', MEDIUM: '#d97706', LOW: '#2563eb' };
export function StatusDonut({ rows, onFilter }) {
  const values = counts(rows, ticketStatuses);
  let offset = 0;
  return <div className="status-chart"><svg viewBox="0 0 160 160" className="status-donut" role="group" aria-label={`Phân bố ${rows.length} Ticket theo năm trạng thái; chi tiết trong chú giải bên dưới`}>
    <circle cx="80" cy="80" r="60" fill="none" stroke="#e2e8f0" strokeWidth="22" />
    {Object.keys(ticketStatuses).map(key => { const size = rows.length ? values[key] / rows.length * 100 : 0; const start = offset; offset += size; return <circle key={key} role="button" tabIndex={values[key] ? 0 : -1} aria-label={`${ticketStatuses[key]}: ${values[key]} Ticket`} onClick={()=>onFilter({status:key})} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onFilter({status:key});}}} cx="80" cy="80" r="60" pathLength="100" fill="none" stroke={colors[key]} strokeWidth="22" strokeDasharray={`${size} ${100-size}`} strokeDashoffset={-start} transform="rotate(-90 80 80)"><title>{ticketStatuses[key]}: {values[key]}</title></circle>; })}
    <text x="80" y="79" textAnchor="middle" className="donut-total">{rows.length}</text><text x="80" y="98" textAnchor="middle" className="donut-caption">Ticket</text>
  </svg><ul className="dashboard-distribution chart-legend" aria-label="Số Ticket theo từng trạng thái">{Object.entries(ticketStatuses).map(([key,label]) => <li key={key} data-distribution={key}><button type="button" onClick={() => onFilter({status:key})} title={`${label}: ${values[key]} Ticket`}><span className="chart-dot" style={{background:colors[key]}} /><span>{label}</span><strong>{values[key]}</strong></button></li>)}</ul></div>;
}
export function PriorityBars({ rows, onFilter }) {
  const labels = {HIGH:'Cao',MEDIUM:'Trung bình',LOW:'Thấp'}, values = counts(rows, labels, 'priority');
  const max = Math.max(1,...Object.values(values));
  return <div className="priority-chart" aria-label="Phân bố mức ưu tiên">{Object.entries(labels).map(([key,label]) => <button key={key} type="button" data-priority-chart={key} onClick={() => onFilter({priority:key})} title={`${label}: ${values[key]} Ticket`}><strong>{values[key]}</strong><span className="priority-track"><span style={{height:`${values[key]/max*100}%`,background:colors[key]}} /></span><span>{label}</span></button>)}</div>;
}
