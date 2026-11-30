// Uses the caller's transaction/locked Ticket. No independent pool or commits.
const { notifyFeedback } = require('./notificationModel');
function conflict(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status, isTicketError: true });
}
async function latestSolution(connection, ticketId) {
  const [[row]] = await connection.execute(
    `SELECT id, version, content, author_id, authored_at, source FROM ticket_solutions
     WHERE ticket_id = ? ORDER BY version DESC LIMIT 1`, [ticketId]);
  return row?.source === 'IT_SUBMISSION' ? row : null;
}
function reworkTimeExpression(employee = false) { return `(SELECT MAX(f.created_at)
  FROM ticket_feedback f JOIN ticket_solutions s ON s.id=f.solution_id
  WHERE f.ticket_id=t.id AND f.type ${employee ? "='REWORK'" : "IN ('REWORK','ADMIN_REWORK')"} AND t.status='IN_PROGRESS'
    AND s.version=(SELECT MAX(v.version) FROM ticket_solutions v WHERE v.ticket_id=t.id)
)`; }
const pendingExpression = `EXISTS (
  SELECT 1 FROM ticket_feedback f JOIN ticket_solutions s ON s.id=f.solution_id
  WHERE f.ticket_id=t.id AND f.type IN ('REWORK','ADMIN_REWORK') AND t.status='IN_PROGRESS'
    AND s.version=(SELECT MAX(v.version) FROM ticket_solutions v WHERE v.ticket_id=t.id)
)`;
async function submit(connection, user, ticket, { type, solutionId, reason, requestKey }) {
  if (type === 'ADMIN_REWORK' ? user.role !== 'ADMIN' : (user.role !== 'EMPLOYEE' || ticket.created_by !== user.id)) {
    throw conflict('TICKET_FEEDBACK_FORBIDDEN', 'Chỉ chủ yêu cầu được xác nhận kết quả.', 403);
  }
  const current = await latestSolution(connection, ticket.id);
  // A processed key from an older round must not affect or approve a newer solution.
  if (!current || current.id !== solutionId || current.content !== ticket.solution) {
    throw conflict('TICKET_SOLUTION_STALE', 'Giải pháp đã thay đổi hoặc chưa có phiên bản IT hợp lệ. Vui lòng làm mới chi tiết.');
  }
  const [[previous]] = await connection.execute('SELECT * FROM ticket_feedback WHERE actor_id=? AND request_key=?', [user.id, requestKey]);
  if (previous) {
    if (previous.ticket_id !== ticket.id || previous.solution_id !== solutionId || previous.type !== type || previous.reason !== reason) {
      throw conflict('TICKET_REQUEST_CONFLICT', 'Mã yêu cầu đã được sử dụng cho một nội dung khác.');
    }
    return { feedback: receipt(previous), replayed: true }; // Acknowledge only, never write again.
  }
  if (ticket.status !== 'RESOLVED') throw conflict('TICKET_NOT_RESOLVED', 'Chỉ xác nhận khi yêu cầu đang chờ kiểm tra kết quả.');
  const [[existing]] = await connection.execute('SELECT id FROM ticket_feedback WHERE solution_id=?', [solutionId]);
  if (existing) throw conflict('TICKET_ALREADY_REVIEWED', 'Phiên bản giải pháp này đã được phản hồi. Vui lòng làm mới chi tiết.');
  const status = type === 'CONFIRM' ? 'CLOSED' : 'IN_PROGRESS';
  await connection.execute('UPDATE tickets SET status=? WHERE id=?', [status, ticket.id]);
  const [history] = await connection.execute(
    'INSERT INTO ticket_history (ticket_id, actor_id, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)',
    [ticket.id, user.id, 'RESOLVED', status, type === 'CONFIRM' ? 'Nhân viên xác nhận đã khắc phục.' : type === 'REWORK' ? 'Nhân viên báo vẫn còn lỗi.' : 'Yêu cầu xử lý lại nội bộ.']);
  const [result] = await connection.execute(
    'INSERT INTO ticket_feedback (ticket_id,solution_id,actor_id,history_id,type,reason,request_key) VALUES (?,?,?,?,?,?,?)',
    [ticket.id, solutionId, user.id, history.insertId, type, reason, requestKey]);
  const [[saved]] = await connection.execute('SELECT * FROM ticket_feedback WHERE id=?', [result.insertId]);
  await notifyFeedback(connection, ticket, saved.id, type);
  return { feedback: receipt(saved), replayed: false };
}
function receipt(row) {
  return { id: row.id, ticket_id: row.ticket_id, solution_id: row.solution_id, actor_id: row.actor_id,
    type: row.type, reason: row.reason, created_at: row.created_at, resulting_status: row.type === 'CONFIRM' ? 'CLOSED' : 'IN_PROGRESS' };
}
module.exports = { latestSolution, pendingExpression, reworkTimeExpression, submit, conflict };
