const time = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
export const needsRework = row => row.status==='IN_PROGRESS' && (row.needs_rework===true || row.needs_rework===1);
export function compareWorkTickets(a,b) {
  return Number(needsRework(b))-Number(needsRework(a))
    || (needsRework(a)&&needsRework(b)?time(b.rework_requested_at)-time(a.rework_requested_at):0)
    || time(b.created_at)-time(a.created_at) || b.id-a.id;
}

export function quickFilters(user) {
  if (user.role === 'EMPLOYEE') return [['all','Tất cả'],['progress','Đang xử lý'],['resolved','Chờ tôi xác nhận'],['closed','Đã hoàn tất']];
  return [['all','Tất cả'], ...(user.role === 'IT' ? [['mine','Của tôi'],['available','Có thể tiếp nhận']] : [['unassigned','Chưa phân công']]), ['progress','Đang xử lý'], ['rework','Cần xử lý lại'], ['new','Chưa tiếp nhận'], ['resolved','Chờ nhân viên xác nhận'], ['closed','Đã hoàn tất']];
}
export function matchesQuick(ticket, quick, user) {
  switch (quick) {
    case 'mine': return ticket.assigned_to === user.id;
    case 'available': return ticket.status === 'NEW' && (ticket.assigned_to === null || ticket.assigned_to === user.id);
    case 'unassigned': return ticket.assigned_to === null && ticket.status !== 'CLOSED';
    case 'rework': return needsRework(ticket) && (user.role !== 'IT' || ticket.assigned_to === user.id);
    case 'progress': return ticket.status === 'IN_PROGRESS' && (user.role !== 'IT' || ticket.assigned_to === user.id);
    case 'resolved': return ticket.status === 'RESOLVED';
    case 'closed': return ticket.status === 'CLOSED';
    case 'new': return ticket.status === 'NEW';
    default: return true;
  }
}
