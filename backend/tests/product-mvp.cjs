// Isolated HTTP tests: real Express/JWT middleware, in-memory DB adapter only.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const jwt=require('jsonwebtoken');
const express=require('express');
const secret=crypto.randomBytes(32).toString('hex');
const safeUser={id:11,name:'Nhân viên thử nghiệm',email:'fixture@example.invalid',role:'EMPLOYEE',status:'ACTIVE'};
let current={...safeUser}, queries=[], exportRows=[], knowledgeRows=[], databaseFailure=false;
function stub(modulePath,exports){const id=require.resolve(modulePath);require.cache[id]={id,filename:id,loaded:true,exports};}
stub('../src/config/env',{});
stub('../src/config/jwt',{getJwtSecret:()=>secret});
stub('../src/config/db',{execute:async(sql,params)=>{
  queries.push({sql,params});
  if(databaseFailure)throw Object.assign(new Error('Synthetic database failure'),{code:'ECONNREFUSED'});
  if(sql.startsWith('SELECT id, name, email, role, status FROM users'))return [[{...current}]];
  if(sql.startsWith('UPDATE users SET name')){assert.deepEqual(params.slice(1),[11,'ACTIVE']);current.name=params[0];return [{affectedRows:1}];}
  if(sql.includes('FROM tickets t LEFT JOIN users'))return [exportRows];
  if(sql.includes('FROM knowledge_articles'))return [knowledgeRows];
  throw new Error('Unexpected mock database operation');
}});
const {exportQuery,csvCell,toCsv}=require('../src/controllers/ticketExportController');
const {searchQuery,snippet}=require('../src/controllers/knowledgeSearchController');
test('Schema comparison ignores only the advancing table counter, not structural changes',()=>{
  const {structuralDDL}=require('./product-mvp-mysql.cjs');
  const empty='CREATE TABLE t (id int NOT NULL AUTO_INCREMENT, PRIMARY KEY (id)) ENGINE=InnoDB';
  const populated=empty+' AUTO_INCREMENT=2';
  assert.equal(structuralDDL(empty),structuralDDL(populated));
  assert.equal(structuralDDL(populated),structuralDDL(empty+' AUTO_INCREMENT=900'));
  for(const changed of [populated.replace('id int','id bigint'),populated.replace(' NOT NULL',''),populated.replace(' AUTO_INCREMENT,',','),populated.replace('PRIMARY KEY (id)','UNIQUE KEY (id)')]) {
    assert.notEqual(structuralDDL(empty),structuralDDL(changed));
  }
});
const app=express();app.use(express.json());app.use('/api/auth',require('../src/routes/authRoutes'));app.use('/api/tickets',require('../src/routes/ticketRoutes'));app.use('/api/knowledge',require('../src/routes/knowledgeArticleRoutes'));app.use(require('../src/middleware/errorMiddleware'));
let server,base;
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
async function request(path,{body,method='GET',auth=true}={}){
  const token=jwt.sign({},secret,{algorithm:'HS256',subject:'11',expiresIn:'1m'});
  return fetch(base+path,{method,headers:{...(auth?{Authorization:`Bearer ${token}`}:{ }),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
}
test('CSV scopes cannot be overridden by assignee filter',()=>{
  for(const role of ['EMPLOYEE','IT','ADMIN']){const q=exportQuery({id:11,role},{assignee:'22'});assert.match(q.sql,/LIMIT 5001/);assert.doesNotMatch(q.sql,/t\.\*|description|password|reason|solution AS/);assert.ok(q.sql.includes('t.assigned_to=?'));if(role!=='ADMIN'){assert.deepEqual(q.params,[11,22]);assert.match(q.sql,role==='IT'?/t.assigned_to=\?/:/t.created_by=\?/);}else assert.deepEqual(q.params,[22]);}
});
test('All filters are parameterized and literal wildcards escaped',()=>{
  const q=exportQuery({id:11,role:'ADMIN'},{search:"50%_! ' OR 1=1",status:'IN_PROGRESS',priority:'HIGH',openOnly:'true',quick:'rework'});
  assert.ok(q.params.includes("%50!%!_!! ' or 1=1%"));assert.ok(!q.sql.includes('OR 1=1'));assert.match(q.sql,/t.status<>'CLOSED'/);assert.match(q.sql,/IS NOT NULL/);
});
test('Every quick filter builds a valid bounded read query',()=>{for(const quick of ['all','mine','available','unassigned','rework','progress','resolved','closed','new'])for(const role of ['EMPLOYEE','IT','ADMIN'])assert.match(exportQuery({id:11,role},{quick}).sql,/^SELECT/);});
test('Unknown filters, arrays, invalid enums and roles rejected',()=>{
  for(const f of [{role:'ADMIN'},{status:'BAD'},{priority:'BAD'},{quick:'BAD'},{assignee:'1 OR 1=1'},{search:['x']},{openOnly:'yes'},{search:'x'.repeat(256)}])assert.throws(()=>exportQuery(safeUser,f),e=>e.status===400);
  assert.throws(()=>exportQuery({...safeUser,role:'OTHER'},{}),e=>e.status===403);
});
test('EMPLOYEE rework excludes ADMIN_REWORK metadata',()=>{assert.ok(!exportQuery(safeUser,{}).sql.includes('ADMIN_REWORK'));assert.ok(exportQuery({...safeUser,role:'ADMIN'},{}).sql.includes('ADMIN_REWORK'));});
test('CSV neutralizes formulas, controls and quotes embedded newlines',()=>{
  for(const text of ['=1+1','+SUM(A1)','-1+1','@SUM(A1)',' \t=1','\r=1','＝1','\nhello'])assert.ok(csvCell(text).startsWith('"\''));
  assert.equal(csvCell('Máy in, "văn phòng"\nTầng 2'),'"Máy in, ""văn phòng""\nTầng 2"');
  assert.equal(csvCell('Tiếng Việt'),'"Tiếng Việt"');
});
test('CSV has BOM, eight safe columns and no internal content',()=>{
  const csv=toCsv([{code:'TKT-1',title:'Máy in',status:'NEW',priority:'LOW',needs_rework:0,description:'DO_NOT_EXPORT',password:'DO_NOT_EXPORT',reason:'DO_NOT_EXPORT'}]);
  assert.equal(csv.charCodeAt(0),0xfeff);assert.ok(csv.includes('Mã Ticket'));assert.ok(!csv.includes('DO_NOT_EXPORT'));assert.equal(csv.split('\r\n')[0].split(',').length,8);
});
test('Export and profile require authentication',async()=>{for(const [path,method] of [['/api/tickets/export.csv','GET'],['/api/auth/me','PATCH']])assert.equal((await request(path,{method,body:method==='PATCH'?{name:'Valid'}:undefined,auth:false})).status,401);});
test('Export HTTP response is real CSV, no-store, attachment',async()=>{
  exportRows=[{code:'TKT-1',title:'Máy in',status:'NEW',priority:'LOW'}];queries=[];
  const r=await request('/api/tickets/export.csv?status=NEW');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/csv/);assert.match(r.headers.get('content-disposition'),/attachment/);assert.equal(r.headers.get('cache-control'),'no-store');const bytes=Buffer.from(await r.arrayBuffer());assert.deepEqual([...bytes.subarray(0,3)],[239,187,191]);assert.ok(queries.every(q=>q.sql.startsWith('SELECT')));
});
test('Over 5000 rows rejected, not silently truncated',async()=>{exportRows=Array(5001).fill({});const r=await request('/api/tickets/export.csv');assert.equal(r.status,422);assert.equal((await r.json()).code,'EXPORT_LIMIT');exportRows=[];});
test('5000 rows and empty export accepted',async()=>{for(const size of [0,5000]){exportRows=Array(size).fill({code:'T',status:'NEW',priority:'LOW'});assert.equal((await request('/api/tickets/export.csv')).status,200);}exportRows=[];});
test('Export malformed filter rejected before query',async()=>{queries=[];const r=await request('/api/tickets/export.csv?status=BAD');assert.equal(r.status,400);assert.ok(!queries.some(q=>q.sql.includes('FROM tickets')));});
test('Profile whitelist rejects privilege, identity and credential fields',async()=>{
  for(const key of ['role','status','email','password','userId','id']){queries=[];const r=await request('/api/auth/me',{method:'PATCH',body:{name:'Valid',[key]:'NOT_ALLOWED'}});assert.equal(r.status,400);assert.ok(!queries.some(q=>q.sql.startsWith('UPDATE')));}
});
test('Profile rejects empty, wrong types, oversized names and controls',async()=>{
  for(const body of [{},{name:''},{name:' '},{name:42},{name:[]},{name:'a'.repeat(101)},{name:'a\nb'},[]])assert.equal((await request('/api/auth/me',{method:'PATCH',body})).status,400);
});
test('Each role can update only its own name without changing access',async()=>{
  for(const role of ['EMPLOYEE','IT','ADMIN']){current={...safeUser,role};const r=await request('/api/auth/me',{method:'PATCH',body:{name:'  Tên mới  '}});assert.equal(r.status,200);const {user}=await r.json();assert.equal(user.name,'Tên mới');assert.equal(user.role,role);assert.equal(user.status,'ACTIVE');assert.equal(user.id,11);assert.equal(user.password,undefined);}
  current={...safeUser};
});
test('Inactive user cannot update or export',async()=>{current.status='INACTIVE';assert.equal((await request('/api/auth/me',{method:'PATCH',body:{name:'Valid'}})).status,401);assert.equal((await request('/api/tickets/export.csv')).status,401);current.status='ACTIVE';});
test('Database failure is safe and not represented as empty success',async()=>{databaseFailure=true;const r=await request('/api/tickets/export.csv');assert.equal(r.status,503);assert.ok(!(await r.text()).includes('Synthetic'));databaseFailure=false;});
test('KB search scopes published on server and rejects employee draft request',()=>{
  const q=searchQuery(safeUser,{q:'máy in'});assert.match(q.sql,/AND status=\?/);assert.ok(q.params.includes('PUBLISHED'));assert.throws(()=>searchQuery(safeUser,{q:'x',status:'DRAFT'}),e=>e.status===403);
  for(const role of ['IT','ADMIN'])assert.ok(searchQuery({...safeUser,role},{q:'x',status:'ARCHIVED'}).params.includes('ARCHIVED'));
});
test('KB search code title content and SQL injection use parameters',()=>{
  const q=searchQuery(safeUser,{q:"%' OR 1=1 --_!"});for(const field of ['code','title','content'])assert.ok(q.sql.includes(field+" LIKE ? ESCAPE '!'"));assert.ok(!q.sql.includes('OR 1=1'));assert.ok(q.params[0].includes("!%' OR 1=1 --!_!!"));
});
test('Vietnamese accented and unaccented queries preserved without claiming DB equivalence',()=>{
  for(const q of ['máy in','may in','điện','dien']){const input=searchQuery(safeUser,{q});assert.equal(input.q,q);assert.equal(input.params[0],`%${q}%`);}
});
test('KB search rejects invalid pagination and fields',()=>{
  for(const q of [{q:''},{q:[]},{q:'a'.repeat(201)},{q:'x',limit:'0'},{q:'x',limit:'51'},{q:'x',offset:'-1'},{q:'x',offset:'100001'},{q:'x',offset:'1 OR 1=1'},{q:'x',role:'ADMIN'}])assert.throws(()=>searchQuery(safeUser,q),e=>e.status===400);
});
test('Snippet is bounded plain text, no generated HTML',()=>{
  assert.ok(snippet('a'.repeat(1000)+'Máy in','Máy in').includes('Máy in'));assert.ok(Array.from(snippet('x'.repeat(1000),'x')).length<=242);assert.equal(snippet('<script>alert(1)</script>','script'),'<script>alert(1)</script>');
});
test('KB search HTTP pagination returns snippet without full content',async()=>{
  knowledgeRows=Array.from({length:3},(_,i)=>({id:i+1,code:`KB-${i}`,title:'Tài liệu',content:'Nội dung riêng cho thử nghiệm',status:'PUBLISHED'}));
  const r=await request('/api/knowledge/search?q=thử&limit=2&offset=0');assert.equal(r.status,200);const data=await r.json();assert.equal(data.articles.length,2);assert.equal(data.nextOffset,2);assert.equal(data.articles[0].content,undefined);assert.ok(data.articles[0].snippet);
  knowledgeRows=[];const empty=await (await request('/api/knowledge/search?q=x')).json();assert.deepEqual(empty.articles,[]);assert.equal(empty.nextOffset,null);
});
test('KB search requires authentication and returns errors instead of fabricated empty results',async()=>{
  assert.equal((await request('/api/knowledge/search?q=x',{auth:false})).status,401);databaseFailure=true;assert.equal((await request('/api/knowledge/search?q=x')).status,503);databaseFailure=false;
});
