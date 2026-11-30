const pool = require('../config/db');
function forbidden() { return Object.assign(new Error('Không có quyền truy cập thông báo.'), {status:403,isTicketError:true}); }
function permitted(user) { if(!['IT','ADMIN'].includes(user.role)) throw forbidden(); }
async function notifyFeedback(c, ticket, feedbackId, type) {
  if(type==='CONFIRM') return;
  // A single SELECT deduplicates an assignee/admin recipient. No reason text is copied.
  await c.execute(`INSERT INTO ticket_notifications (recipient_id,ticket_id,feedback_id,type)
    SELECT u.id,?,?,? FROM users u WHERE (u.id=? AND u.role='IT')
      OR (?='REWORK' AND u.role='ADMIN' AND u.status='ACTIVE')`,
    [ticket.id,feedbackId,type==='REWORK'?'EMPLOYEE_REWORK':'ADMIN_REWORK',ticket.assigned_to,type]);
}
async function notifyAssignment(c,ticketId,assignmentId,recipientId) {
  await c.execute("INSERT INTO ticket_notifications (recipient_id,ticket_id,assignment_id,type) VALUES (?,?,?,'ASSIGNMENT')",[recipientId,ticketId,assignmentId]);
}
async function list(user,{limit,before}) {
  permitted(user);
  const [rows]=await pool.execute(`SELECT n.id,n.ticket_id,t.code AS ticket_code,t.title AS ticket_title,n.type,n.created_at,n.read_at
    FROM ticket_notifications n JOIN tickets t ON t.id=n.ticket_id
    WHERE n.recipient_id=? ${before?'AND n.id<?':''} ORDER BY n.id DESC LIMIT ${limit+1}`,
    before?[user.id,before]:[user.id]);
  const [[counts]]=await pool.execute('SELECT COUNT(*) AS total FROM ticket_notifications n JOIN tickets t ON t.id=n.ticket_id WHERE n.recipient_id=? AND n.read_at IS NULL',[user.id]);
  return {notifications:rows.slice(0,limit),unreadCount:counts.total,nextCursor:rows.length>limit?rows[limit-1].id:null};
}
async function read(user,id) {
  permitted(user);
  await pool.execute('UPDATE ticket_notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP) WHERE id=? AND recipient_id=?',[id,user.id]);
  const [[notification]]=await pool.execute('SELECT id,ticket_id,read_at FROM ticket_notifications WHERE id=? AND recipient_id=?',[id,user.id]);
  if(!notification) throw Object.assign(new Error('Không tìm thấy thông báo.'),{status:404,isTicketError:true});
  return notification;
}
module.exports={notifyFeedback,notifyAssignment,list,read};
