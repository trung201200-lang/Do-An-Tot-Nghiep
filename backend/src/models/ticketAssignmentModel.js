const { conflict } = require('./ticketFeedbackModel');
const { notifyAssignment } = require('./notificationModel');
async function assign(c,user,ticket,{assigneeId,expectedAssigneeId,requestKey}) {
  if(user.role!=='ADMIN')throw conflict('TICKET_ASSIGN_FORBIDDEN','Chỉ ADMIN được phân công IT.',403);
  const [[previous]]=await c.execute('SELECT * FROM ticket_assignments WHERE actor_id=? AND request_key=?',[user.id,requestKey]);
  if(previous){
    if(previous.ticket_id!==ticket.id||previous.to_assignee_id!==assigneeId||previous.from_assignee_id!==expectedAssigneeId)throw conflict('TICKET_REQUEST_CONFLICT','Mã yêu cầu đã được dùng cho nội dung khác.');
    return {assignment:{id:previous.id,ticket_id:ticket.id,to_assignee_id:previous.to_assignee_id},replayed:true};
  }
  if(ticket.status==='CLOSED')throw conflict('TICKET_CLOSED','Ticket đã đóng, không thể phân công.');
  if(ticket.assigned_to!==expectedAssigneeId)throw conflict('TICKET_ASSIGNEE_STALE','Người phụ trách đã thay đổi. Vui lòng làm mới chi tiết.');
  const [[target]]=await c.execute('SELECT id,role,status FROM users WHERE id=? FOR UPDATE',[assigneeId]);
  if(!target||target.role!=='IT'||target.status!=='ACTIVE')throw conflict('TICKET_ASSIGNEE_INVALID','Chỉ được phân công cho tài khoản IT đang hoạt động.',400);
  if(ticket.assigned_to===assigneeId)return {unchanged:true,replayed:false};
  await c.execute('UPDATE tickets SET assigned_to=? WHERE id=?',[assigneeId,ticket.id]);
  const [h]=await c.execute('INSERT INTO ticket_history (ticket_id,actor_id,old_status,new_status,note) VALUES (?,?,?,?,?)',[ticket.id,user.id,ticket.status,ticket.status,'Phân công nhân viên IT.']);
  const [r]=await c.execute('INSERT INTO ticket_assignments (ticket_id,actor_id,from_assignee_id,to_assignee_id,history_id,request_key) VALUES (?,?,?,?,?,?)',[ticket.id,user.id,ticket.assigned_to,assigneeId,h.insertId,requestKey]);
  await notifyAssignment(c,ticket.id,r.insertId,assigneeId);
  return {assignment:{id:r.insertId,ticket_id:ticket.id,to_assignee_id:assigneeId},replayed:false};
}
module.exports={assign};
