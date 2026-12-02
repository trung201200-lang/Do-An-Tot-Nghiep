const pool = require('../config/db');
const { reworkTimeExpression } = require('../models/ticketFeedbackModel');

const statuses = { NEW:'Mới', RECEIVED:'Đã tiếp nhận', IN_PROGRESS:'Đang xử lý', RESOLVED:'Chờ xác nhận', CLOSED:'Đã đóng' };
const priorities = { LOW:'Thấp', MEDIUM:'Trung bình', HIGH:'Cao' };
const invalid = () => Object.assign(new Error('Bộ lọc xuất CSV không hợp lệ.'), {status:400,isTicketError:true});
function exportQuery(user, filters) {
  if (!['EMPLOYEE','IT','ADMIN'].includes(user.role)) throw Object.assign(invalid(),{status:403});
  const allowed = ['search','status','priority','quick','assignee','openOnly'];
  if (Object.keys(filters).some(key=>!allowed.includes(key)) || Object.values(filters).some(value=>typeof value!=='string')) throw invalid();
  if ((filters.search||'').length>255 || (filters.status&&!Object.hasOwn(statuses,filters.status)) || (filters.priority&&!Object.hasOwn(priorities,filters.priority))) throw invalid();
  if (filters.assignee && !/^[1-9]\d{0,9}$/.test(filters.assignee)) throw invalid();
  if (filters.openOnly && !['true','false'].includes(filters.openOnly)) throw invalid();
  const where=[], params=[], rework=`(${reworkTimeExpression(user.role==='EMPLOYEE')} IS NOT NULL)`;
  if(user.role==='EMPLOYEE'){where.push('t.created_by=?');params.push(user.id);}
  if(user.role==='IT'){where.push('t.assigned_to=?');params.push(user.id);}
  if(filters.status){where.push('t.status=?');params.push(filters.status);}
  if(filters.priority){where.push('t.priority=?');params.push(filters.priority);}
  if(filters.assignee){where.push('t.assigned_to=?');params.push(Number(filters.assignee));}
  if(filters.openOnly==='true')where.push("t.status<>'CLOSED'");
  const search=(filters.search||'').trim().toLocaleLowerCase('vi');
  if(search){where.push("LOWER(CONCAT(t.code,' ',t.title)) COLLATE utf8mb4_bin LIKE ? ESCAPE '!'");params.push('%'+search.replace(/[!%_]/g,'!$&')+'%');}
  switch(filters.quick||'all'){
    case 'all':break;
    case 'mine':where.push('t.assigned_to=?');params.push(user.id);break;
    case 'available':where.push("t.status='NEW' AND (t.assigned_to IS NULL OR t.assigned_to=?)");params.push(user.id);break;
    case 'unassigned':where.push("t.assigned_to IS NULL AND t.status<>'CLOSED'");break;
    case 'rework':where.push(rework);if(user.role==='IT'){where.push('t.assigned_to=?');params.push(user.id);}break;
    case 'progress':where.push("t.status='IN_PROGRESS'");if(user.role==='IT'){where.push('t.assigned_to=?');params.push(user.id);}break;
    case 'resolved':where.push("t.status='RESOLVED'");break;
    case 'closed':where.push("t.status='CLOSED'");break;
    case 'new':where.push("t.status='NEW'");break;
    default:throw invalid();
  }
  return {sql:`SELECT t.code,t.title,t.status,t.priority,assignee.name AS assignee_name,t.created_at,t.updated_at,${rework} AS needs_rework
    FROM tickets t LEFT JOIN users assignee ON assignee.id=t.assigned_to
    ${where.length?'WHERE '+where.map(w=>`(${w})`).join(' AND '):''} ORDER BY t.id DESC LIMIT 5001`,params};
}
function csvCell(value) {
  let text = value instanceof Date ? value.toISOString() : String(value ?? '');
  // Quote CSV structure AND neutralize spreadsheet formulas/control prefixes.
  if (/^[\s\u0000-\u001f\u007f]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\r\n]/.test(text)) text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
function toCsv(rows) {
  const lines=[['Mã Ticket','Tiêu đề','Trạng thái','Mức ưu tiên','Người phụ trách','Ngày tạo','Ngày cập nhật','Cần xử lý lại'],...rows.map(t=>[t.code,t.title,statuses[t.status],priorities[t.priority],t.assignee_name||'Chưa phân công',t.created_at,t.updated_at,t.needs_rework?'Có':'Không'])];
  return '\ufeff'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
async function exportCsv(req,res) {
  const {sql,params}=exportQuery(req.user,req.query);
  const [rows]=await pool.execute(sql,params);
  if(rows.length>5000)return res.status(422).json({success:false,code:'EXPORT_LIMIT',message:'Kết quả vượt 5.000 dòng. Vui lòng thu hẹp bộ lọc.'});
  res.set('Cache-Control','no-store');
  res.set('Content-Type','text/csv; charset=utf-8');
  res.set('Content-Disposition','attachment; filename="tickets.csv"');
  return res.send(toCsv(rows));
}
module.exports={exportCsv,exportQuery,csvCell,toCsv};
