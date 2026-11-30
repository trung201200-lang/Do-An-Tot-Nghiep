const { randomBytes } = require('node:crypto');
const pool = require('../config/db');
const feedback = require('./ticketFeedbackModel');
const assignments = require('./ticketAssignmentModel');

const selectTicket = `SELECT t.*, creator.name AS creator_name, assignee.name AS assignee_name
  FROM tickets t JOIN users creator ON creator.id = t.created_by
  LEFT JOIN users assignee ON assignee.id = t.assigned_to`;

function businessError(status, message) {
  return Object.assign(new Error(message), { status, isTicketError: true });
}

async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function recordHistory(connection, id, actorId, oldStatus, newStatus, note) {
  await connection.execute(
    'INSERT INTO ticket_history (ticket_id, actor_id, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)',
    [id, actorId, oldStatus, newStatus, note],
  );
}

async function recordSolution(connection, ticket, actorId, content) {
  // change() already holds the Ticket row lock: version allocation is serialized.
  const [[latest]] = await connection.execute(
    'SELECT MAX(version) AS version FROM ticket_solutions WHERE ticket_id = ?', [ticket.id],
  );
  // Preserve a pre-existing solution even if it predates the migration snapshot.
  // Unknown authorship/time must never be attributed to the current IT operator.
  if (latest.version === null && ticket.solution != null && ticket.solution.length > 0) {
    await connection.execute(
      `INSERT INTO ticket_solutions (ticket_id, version, content, author_id, authored_at, source)
       VALUES (?, 0, ?, NULL, NULL, 'LEGACY_SNAPSHOT')`, [ticket.id, ticket.solution],
    );
  }
  await connection.execute(
    `INSERT INTO ticket_solutions (ticket_id, version, content, author_id, authored_at, source)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, 'IT_SUBMISSION')`,
    [ticket.id, Number(latest.version ?? 0) + 1, content, actorId],
  );
}

async function create(user, title, description) {
  return transaction(async (connection) => {
    // Mã tạm chỉ tồn tại trong transaction; mã chính dùng ID tự tăng, không dùng MAX(id).
    const temporaryCode = `TMP-${randomBytes(12).toString('hex')}`;
    const [result] = await connection.execute(
      'INSERT INTO tickets (code, title, description, created_by) VALUES (?, ?, ?, ?)',
      [temporaryCode, title, description, user.id],
    );
    const code = `TKT-${String(result.insertId).padStart(6, '0')}`;
    await connection.execute('UPDATE tickets SET code = ? WHERE id = ?', [code, result.insertId]);
    await recordHistory(connection, result.insertId, user.id, null, 'NEW', 'Ticket được tạo');
    const [[ticket]] = await connection.execute(selectTicket + ' WHERE t.id = ?', [result.insertId]);
    return ticket;
  });
}

async function list(user) {
  const query = user.role === 'EMPLOYEE' ? ' WHERE t.created_by = ?' : '';
  const time = feedback.reworkTimeExpression(user.role === 'EMPLOYEE');
  const selection = selectTicket.replace('t.*,', `t.*, (${time} IS NOT NULL) AS needs_rework, ${time} AS rework_requested_at,`);
  const order = user.role === 'EMPLOYEE' ? 't.created_at DESC, t.id DESC' : 'needs_rework DESC, rework_requested_at DESC, t.created_at DESC, t.id DESC';
  const [rows] = await pool.execute(selection + query + ' ORDER BY ' + order, user.role === 'EMPLOYEE' ? [user.id] : []);
  return rows;
}

async function detail(user, id) {
  // Cùng một snapshot để trạng thái và lịch sử nhất quán khi đang có cập nhật.
  return transaction(async (connection) => {
    const [[ticket]] = await connection.execute(selectTicket + ' WHERE t.id = ?', [id]);
    if (!ticket) throw businessError(404, 'Không tìm thấy Ticket.');
    if (user.role === 'EMPLOYEE' && ticket.created_by !== user.id) {
      throw businessError(403, 'Bạn không có quyền xem Ticket này.');
    }
    const [history] = await connection.execute(
      `SELECT h.id, h.ticket_id, h.actor_id, u.name AS actor_name, u.role AS actor_role, h.old_status, h.new_status, h.note, h.created_at,
       f.type AS feedback_type, f.reason AS feedback_reason, s.version AS solution_version,
       a.id AS assignment_id, oldIT.name AS previous_assignee, newIT.name AS new_assignee
       FROM ticket_history h JOIN users u ON u.id = h.actor_id
       LEFT JOIN ticket_feedback f ON f.history_id=h.id LEFT JOIN ticket_solutions s ON s.id=f.solution_id
       LEFT JOIN ticket_assignments a ON a.history_id=h.id
       LEFT JOIN users oldIT ON oldIT.id=a.from_assignee_id LEFT JOIN users newIT ON newIT.id=a.to_assignee_id
       WHERE h.ticket_id = ? ORDER BY h.created_at ASC, h.id ASC`, [id],
    );
    const current_resolution = await feedback.latestSolution(connection, id);
    const [[pending]] = await connection.execute(`SELECT ${feedback.reworkTimeExpression(user.role === 'EMPLOYEE')} AS rework_requested_at FROM tickets t WHERE t.id=?`, [id]);
    let solutions;
    if(user.role!=='EMPLOYEE') {
      [solutions]=await connection.execute(`SELECT s.id,s.version,s.content,s.source,s.author_id,u.name AS author_name,s.authored_at,s.recorded_at,
        f.type AS feedback_type,f.reason AS feedback_reason,f.created_at AS feedback_at,reviewer.name AS feedback_author
        FROM ticket_solutions s LEFT JOIN users u ON u.id=s.author_id LEFT JOIN ticket_feedback f ON f.solution_id=s.id
        LEFT JOIN users reviewer ON reviewer.id=f.actor_id WHERE s.ticket_id=? ORDER BY s.version DESC`,[id]);
    }
    return { ...ticket, current_resolution, needs_rework: Boolean(pending.rework_requested_at), rework_requested_at:pending.rework_requested_at,
      ...(solutions ? {solutions}:{}), history: history.filter(entry => user.role!=='EMPLOYEE'||(entry.feedback_type!=='ADMIN_REWORK'&&!entry.assignment_id)).map(entry => {
      const { actor_role, ...visible } = entry;
      if (user.role !== 'EMPLOYEE') return visible;
      // Old free-text notes have no visibility classification: never expose them to EMPLOYEE.
      // Only structured employee feedback and generated public status text are returned.
      return { ...visible, ...(actor_role === 'ADMIN' ? { actor_id: null, actor_name: 'Bộ phận hỗ trợ' } : {}),
        note: entry.feedback_type === 'CONFIRM' ? 'Nhân viên xác nhận đã khắc phục.' : entry.feedback_type === 'REWORK' ? 'Nhân viên báo vẫn còn lỗi.' : 'Cập nhật tiến trình hỗ trợ.' };
    }) };
  });
}

async function change(user, id, action, value) {
  return transaction(async (connection) => {
    // Khóa dòng ngăn hai IT cùng tiếp nhận hoặc ghi trùng lịch sử.
    const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id = ? FOR UPDATE', [id]);
    if (!ticket) throw businessError(404, 'Không tìm thấy Ticket.');
    if (action === 'status' && (value.status === 'CLOSED' || ticket.status === 'RESOLVED')) {
      throw feedback.conflict('TICKET_EMPLOYEE_CONFIRMATION_REQUIRED', 'Kết quả cần được chủ yêu cầu xác nhận qua thao tác xác nhận hoặc báo còn lỗi.');
    }
    if (action === 'status' && value.status === 'RESOLVED' && (user.role !== 'IT' || ticket.assigned_to !== user.id)) {
      throw businessError(403, 'Chỉ nhân viên IT phụ trách được gửi giải pháp xử lý.');
    }
    if (action === 'accept') {
      if(user.role!=='IT'||(ticket.assigned_to!==null&&ticket.assigned_to!==user.id))throw businessError(403,'Chỉ IT được phân công hoặc IT nhận yêu cầu chưa phân công được tiếp nhận.');
      if (ticket.status !== 'NEW') throw businessError(409, 'Chỉ được tiếp nhận Ticket đang ở trạng thái Mới.');
      await connection.execute('UPDATE tickets SET assigned_to = ?, status = ? WHERE id = ?', [user.id, 'RECEIVED', id]);
      await recordHistory(connection, id, user.id, ticket.status, 'RECEIVED', 'Đã tiếp nhận Ticket');
    } else {
      if (user.role === 'IT' && ticket.assigned_to !== null && ticket.assigned_to !== user.id) {
        throw businessError(403, 'Ticket đã được giao cho nhân viên IT khác.');
      }
      if (ticket.status === 'CLOSED') throw businessError(409, 'Ticket đã đóng, chỉ được xem.');
      if (action === 'priority') {
        await connection.execute('UPDATE tickets SET priority = ? WHERE id = ?', [value.priority, id]);
      } else {
        const transitions = { RECEIVED: ['IN_PROGRESS'], IN_PROGRESS: ['RESOLVED'] };
        if (!transitions[ticket.status]?.includes(value.status)) {
          throw businessError(409, 'Chuyển trạng thái không hợp lệ. Ticket mới phải được tiếp nhận trước.');
        }
        if (user.role === 'IT' && ticket.assigned_to !== user.id) {
          throw businessError(403, 'Bạn phải là nhân viên đã tiếp nhận Ticket này.');
        }
        // Khi giải quyết lại phải gửi giải pháp mới; giữ giải pháp cũ để tham khảo lúc mở lại.
        const solution = value.status === 'RESOLVED' ? value.solution : ticket.solution;
        if (value.status === 'RESOLVED') await recordSolution(connection, ticket, user.id, solution);
        await connection.execute('UPDATE tickets SET status = ?, solution = ? WHERE id = ?', [value.status, solution, id]);
        await recordHistory(connection, id, user.id, ticket.status, value.status, 'Cập nhật trạng thái Ticket');
      }
    }
    const [[updated]] = await connection.execute(selectTicket + ' WHERE t.id = ?', [id]);
    return updated;
  });
}

async function lockedOperation(id, work) {
  try {
    return await transaction(async connection => {
      const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id=? FOR UPDATE', [id]);
      if (!ticket) throw businessError(404, 'Không tìm thấy Ticket.');
      return work(connection, ticket);
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw feedback.conflict('TICKET_REQUEST_CONFLICT', 'Phản hồi đã được ghi nhận hoặc mã yêu cầu bị trùng. Vui lòng làm mới chi tiết.');
    if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) throw feedback.conflict('TICKET_CONCURRENT_CHANGE', 'Có thao tác đồng thời. Vui lòng làm mới chi tiết và thử lại.');
    throw error;
  }
}
const respond = (user,id,input) => lockedOperation(id,(c,ticket)=>feedback.submit(c,user,ticket,input));
const assign = (user,id,input) => lockedOperation(id,(c,ticket)=>assignments.assign(c,user,ticket,input));
async function assignees() { return (await pool.query("SELECT id,name,email FROM users WHERE role='IT' AND status='ACTIVE' ORDER BY name,id"))[0]; }
module.exports = { create, list, detail, change, respond, assign, assignees };
