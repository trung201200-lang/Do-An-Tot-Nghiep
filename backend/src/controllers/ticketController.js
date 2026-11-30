const tickets = require('../models/ticketModel');
const { parseId } = require('../utils/validation');
const priorities = ['LOW', 'MEDIUM', 'HIGH'];
const statuses = ['NEW', 'RECEIVED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

function invalid(res, message) { return res.status(400).json({ success: false, message }); }
function validBody(body, allowed) {
  return body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).every(key => allowed.includes(key));
}
function text(value) { return typeof value === 'string' ? value.trim() : ''; }

async function create(req, res) {
  if (!validBody(req.body, ['title', 'description'])) return invalid(res, 'Chỉ được gửi tiêu đề và mô tả sự cố.');
  const title = text(req.body.title), description = text(req.body.description);
  if (!title || title.length > 255 || !description || description.length > 4000) {
    return invalid(res, 'Tiêu đề bắt buộc, tối đa 255 ký tự; mô tả bắt buộc, tối đa 4000 ký tự.');
  }
  const ticket = await tickets.create(req.user, title, description);
  res.status(201).json({ success: true, message: 'Đã tạo yêu cầu hỗ trợ.', ticket });
}
async function list(req, res) {
  res.json({ success: true, tickets: await tickets.list(req.user) });
}
async function detail(req, res) {
  const id = parseId(req.params.id);
  if (!id) return invalid(res, 'ID Ticket không hợp lệ.');
  res.json({ success: true, ticket: await tickets.detail(req.user, id) });
}
async function accept(req, res) {
  const id = parseId(req.params.id);
  if (!id) return invalid(res, 'ID Ticket không hợp lệ.');
  if (!validBody(req.body ?? {}, [])) return invalid(res, 'Tiếp nhận không cho phép truyền người xử lý hoặc trường khác.');
  res.json({ success: true, ticket: await tickets.change(req.user, id, 'accept') });
}
async function priority(req, res) {
  const id = parseId(req.params.id);
  if (!id) return invalid(res, 'ID Ticket không hợp lệ.');
  if (!validBody(req.body, ['priority']) || !priorities.includes(req.body.priority)) return invalid(res, 'Priority phải là LOW, MEDIUM hoặc HIGH.');
  res.json({ success: true, ticket: await tickets.change(req.user, id, 'priority', req.body) });
}
async function status(req, res) {
  const id = parseId(req.params.id);
  if (!id) return invalid(res, 'ID Ticket không hợp lệ.');
  if (!validBody(req.body, ['status', 'solution']) || !statuses.includes(req.body.status)) return invalid(res, 'Trạng thái hoặc dữ liệu gửi lên không hợp lệ.');
  const solution = text(req.body.solution);
  if (req.body.status === 'RESOLVED' && (!solution || solution.length > 4000)) return invalid(res, 'Phải nhập giải pháp, tối đa 4000 ký tự, trước khi đánh dấu đã giải quyết.');
  if (req.body.status !== 'RESOLVED' && Object.hasOwn(req.body, 'solution')) return invalid(res, 'Chỉ ghi giải pháp khi chuyển sang Đã giải quyết.');
  res.json({ success: true, ticket: await tickets.change(req.user, id, 'status', { status: req.body.status, solution }) });
}
function respond(type) {
  return async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return invalid(res, 'ID Ticket không hợp lệ.');
    const allowed = type !== 'CONFIRM' ? ['solutionId', 'reason'] : ['solutionId'];
    if (!validBody(req.body, allowed) || !Number.isInteger(req.body.solutionId) || !parseId(req.body.solutionId)) return invalid(res, 'Phiên bản giải pháp không hợp lệ.');
    const requestKey = req.get('Idempotency-Key');
    if (typeof requestKey !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestKey)) return invalid(res, 'Mã chống gửi trùng không hợp lệ.');
    const reason = type !== 'CONFIRM' ? text(req.body.reason) : null;
    if (type !== 'CONFIRM' && (!reason || reason.length > 4000)) return invalid(res, 'Vui lòng nhập lý do xử lý lại, tối đa 4000 ký tự.');
    const result = await tickets.respond(req.user, id, { type, solutionId: req.body.solutionId, reason, requestKey });
    res.json({ success: true, ...result });
  };
}
async function assign(req,res) {
  const id=parseId(req.params.id), key=req.get('Idempotency-Key'), body=req.body;
  if(!id||!validBody(body,['assigneeId','expectedAssigneeId'])||!Number.isInteger(body.assigneeId)||!parseId(body.assigneeId)
    || !(body.expectedAssigneeId===null||(Number.isInteger(body.expectedAssigneeId)&&parseId(body.expectedAssigneeId)))
    || typeof key!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(key))return invalid(res,'Dữ liệu phân công hoặc mã chống gửi trùng không hợp lệ.');
  res.json({success:true,...await tickets.assign(req.user,id,{...body,requestKey:key})});
}
async function assignees(req,res){res.json({success:true,assignees:await tickets.assignees()});}
module.exports = { create, list, detail, accept, priority, status, assign, assignees,
  confirm: respond('CONFIRM'), rework: respond('REWORK'), adminRework:respond('ADMIN_REWORK') };
