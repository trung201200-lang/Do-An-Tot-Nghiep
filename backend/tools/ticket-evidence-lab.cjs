// Existing evidence CLI extension. Nothing connects or starts at module import.
// Only run() connects, after hidden interactive TEST credentials. No .env loading.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const DATABASE='it_support_rag_ticket_test_1796197860337_cda6b9';
const ROOT=path.resolve(__dirname,'../..');
const TABLES=['users','tickets','ticket_history','knowledge_articles','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'];
const RELATED=['ticket_history','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'];
const ACCOUNTS={employee:['employee@evidence.invalid','EMPLOYEE'],other:['employee-b@evidence.invalid','EMPLOYEE'],itA:['it-a@evidence.invalid','IT'],itB:['it-b@evidence.invalid','IT'],admin:['admin@evidence.invalid','ADMIN']};
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function ensure(ok,code){if(!ok)throw Object.assign(Error(code),{safeCode:code});}
function guard(database,user,host='127.0.0.1'){
 ensure(database===DATABASE&&host==='127.0.0.1','EXACT_TEST_DATABASE_REQUIRED');
 ensure(typeof user==='string'&&/^[a-zA-Z0-9_]+$/.test(user)&&!['root','helpdesk_runtime'].includes(user.toLowerCase()),'TEST_CREDENTIAL_REQUIRED');
}
function identity(row,user){guard(row?.db,user);ensure([user+'@localhost',user+'@127.0.0.1'].includes(row.account),'TEST_IDENTITY_MISMATCH');}
function verifyGrants(rows){
 const allowed=new Set(TABLES.flatMap(table=>(['users','tickets','knowledge_articles','ticket_notifications'].includes(table)?['SELECT','INSERT','UPDATE']:['SELECT','INSERT']).map(p=>table+':'+p))),actual=new Set();
 for(const row of rows){const g=Object.values(row)[0];ensure(typeof g==='string'&&!/WITH GRANT OPTION/i.test(g),'TEST_GRANTS_UNSAFE');
  if(/^GRANT USAGE ON \*\.\* TO /i.test(g))continue;
  const match=/^GRANT ([A-Z_, ]+) ON `([^`]+)`\.`([^`]+)` TO /i.exec(g);
  ensure(match&&match[2]===DATABASE,'TEST_GRANTS_OUTSIDE_TARGET');
  for(const p of match[1].split(',').map(p=>p.trim().toUpperCase())){const key=match[3]+':'+p;ensure(allowed.has(key),'TEST_GRANTS_UNSAFE');actual.add(key);}
 }
 ensure(actual.size===allowed.size,'TEST_GRANTS_INCOMPLETE');
}
function sanitize(value,secrets=[]){
 const clean=require('./rag-evidence.cjs').sanitize(value,secrets);
 // Also handle bcrypt strings under arbitrary keys, not only a password field.
 return JSON.parse(JSON.stringify(clean).replace(/\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g,'[REDACTED_BCRYPT]'));
}
function source(route){
 if(route.startsWith('/api/auth'))return ['src/routes/authRoutes.js','src/controllers/authController.js:login/me','src/middleware/authMiddleware.js:authenticate','src/models/userModel.js:findByEmail/findById'];
 if(route.startsWith('/api/notifications'))return ['src/routes/notificationRoutes.js','src/models/notificationModel.js:list/read'];
 const action=route.split('/').at(-1);
 const controller={confirm:'respond(CONFIRM)',rework:'respond(REWORK)',assignment:'assign',assignees:'assignees',status:'status',accept:'accept',priority:'priority'}[action]||'create/list/detail';
 return ['src/routes/ticketRoutes.js','src/controllers/ticketController.js:'+controller,
  ...(['confirm','rework'].includes(action)?['src/models/ticketModel.js:lockedOperation/respond','src/models/ticketFeedbackModel.js:submit/latestSolution','src/models/notificationModel.js:notifyFeedback']:
  action==='assignment'?['src/models/ticketModel.js:lockedOperation/assign','src/models/ticketAssignmentModel.js:assign','src/models/notificationModel.js:notifyAssignment']:
  ['status','accept','priority'].includes(action)?['src/models/ticketModel.js:change/recordSolution/recordHistory/transaction']:['src/models/ticketModel.js:create/list/detail/transaction'])];
}
function ticketState(s,id){
 return {ticket:s.rows.tickets.find(t=>t.id===id)||null,...Object.fromEntries(RELATED.map(t=>[t,s.rows[t].filter(r=>r.ticket_id===id)]))};
}
function summary(s,id){return {counts:Object.fromEntries(TABLES.map(t=>[t,s.rows[t].length])),ticketState:ticketState(s,id)};}
function preserved(before,after,id){
 ensure(digest(before.schema)===digest(after.schema),'SCHEMA_CHANGED');
 for(const table of TABLES){
  const ids=new Set(before.rows[table].map(r=>r.id));
  ensure(digest(before.rows[table])===digest(after.rows[table].filter(r=>ids.has(r.id))),'EXISTING_'+table.toUpperCase()+'_CHANGED');
  const added=after.rows[table].filter(r=>!ids.has(r.id));
  if(['users','knowledge_articles'].includes(table)||id===null)ensure(!added.length,'UNEXPECTED_ROWS_'+table.toUpperCase());
  else ensure(added.every(r=>table==='tickets'?r.id===id:r.ticket_id===id),'FOREIGN_TICKET_ROWS');
 }
}
function same(a,b){ensure(digest(a)===digest(b),'REJECTED_OR_REPLAY_CHANGED_DATA');}
function unique(rows,key){ensure(new Set(rows.map(key)).size===rows.length,'DUPLICATE_'+key.name.toUpperCase());}
function consistency(s,id){
 const t=ticketState(s,id);
 unique(t.ticket_solutions,function version(r){return r.version;});
 unique(t.ticket_feedback,function solution(r){return r.solution_id;});
 for(const table of ['ticket_feedback','ticket_assignments'])unique(t[table],function request(r){return r.actor_id+':'+r.request_key;});
 unique(t.ticket_notifications,function notification(r){return r.recipient_id+':'+(r.feedback_id?'f'+r.feedback_id:'a'+r.assignment_id);});
 return t;
}
function newReport(scope='REAL_HTTP_AUTH_MYSQL_TEST_TICKET'){
 return {runId:crypto.randomUUID(),scope,database:DATABASE,status:'RUNNING',mainAccessed:false,startedAt:new Date().toISOString(),events:[],assertions:[],ticketId:null,ticketCode:null,createAttempted:false,writeAttempted:false,studentReview:'PENDING',rag:'NOT_RUN_EXISTING_EVIDENCE_NOT_A_NEW_REQUEST',adminRework:'NOT_TESTED'};
}
// Pure orchestration boundary: unit tests supply only in-memory adapters.
async function execute(io,out){
 let baseline,accounts,current;
 const event=e=>{out.events.push(e);io.journal(e);};
 const check=(label,expected,actual)=>{
  const pass=digest(expected)===digest(actual);out.assertions.push({label,expected,actual,pass});
  event({kind:'ASSERTION',label,expected,actual,pass});ensure(pass,'ASSERTION_FAILED');
 };
 const pause=async label=>{out.checkpoint=label;event({kind:'PAUSE',label});ensure(await io.confirm(label),'CANCELLED');};
 const refresh=async()=>{await io.identity();const s=await io.snapshot();preserved(baseline,s,out.ticketId);if(out.ticketId)consistency(s,out.ticketId);return s;};
 async function request(actor,method,route,body,expected=200,key,{unchanged=false}={}){
  out.checkpoint=method+' '+route;const before=await refresh();
  if(method!=='GET')ensure(out.approved===true,'WRITE_CONFIRMATION_REQUIRED');
  event({kind:'REQUEST_START',actor,role:accounts[actor]?.role||null,actorId:accounts[actor]?.id||null,method,path:route,request:body??null,key:key??null,expectedStatus:expected,source:source(route)});
  if(method!=='GET')out.writeAttempted=true;
  const start=performance.now();let reply;
  try{reply=await io.call(actor,method,route,body,key);}catch(e){event({kind:'REQUEST_INDETERMINATE',method,path:route,elapsedMs:performance.now()-start});throw e;}
  // Persist ID immediately, even before checking HTTP status or running SELECTs.
  if(method==='POST'&&route==='/api/tickets'&&Number.isSafeInteger(reply.body?.ticket?.id)){
   out.ticketId=reply.body.ticket.id;out.ticketCode=reply.body.ticket.code;event({kind:'TICKET_IDENTIFIED',ticketId:out.ticketId,ticketCode:out.ticketCode});
  }
  event({kind:'HTTP',actor,role:accounts[actor]?.role||null,actorId:accounts[actor]?.id||null,method,path:route,request:body??null,status:reply.status,response:reply.body,expectedStatus:expected,elapsedMs:performance.now()-start,source:source(route)});
  const after=await io.snapshot();event({kind:'SQL_BEFORE_AFTER',path:route,before:summary(before,out.ticketId),after:summary(after,out.ticketId)});
  preserved(baseline,after,out.ticketId);if(out.ticketId)consistency(after,out.ticketId);
  if(unchanged||expected>=400)same(before,after);
  check(method+' '+route+' HTTP',expected,reply.status);current=after;return reply.body;
 }
 const state=()=>ticketState(current,out.ticketId);
 async function verify(status,versions){
  current=await refresh();const s=state();check('SQL status',status,s.ticket.status);check('SQL versions',versions,s.ticket_solutions.length);
  check('Priority preserved','LOW',s.ticket.priority);
  for(const actor of ['employee','itA','itB','admin']){
   const view=(await request(actor,'GET','/api/tickets/'+out.ticketId)).ticket;
   for(const field of ['status','priority','assigned_to','solution'])check(actor+' API/SQL '+field,s.ticket[field],view[field]);
   const privateHistory=new Set([...s.ticket_assignments.map(r=>r.history_id),...s.ticket_feedback.filter(r=>r.type==='ADMIN_REWORK').map(r=>r.history_id)]);
   check(actor+' history IDs',s.ticket_history.filter(r=>actor!=='employee'||!privateHistory.has(r.id)).map(r=>r.id),view.history.map(r=>r.id));
   if(actor==='employee')check('Employee has no private solutions array',false,Object.hasOwn(view,'solutions'));
   else check(actor+' all solution versions',s.ticket_solutions.map(r=>r.version).sort(),view.solutions.map(r=>r.version).sort());
   if(versions){const latest=s.ticket_solutions.at(-1);check(actor+' latest solution',latest.id,view.current_resolution?.id);check(actor+' current solution content',latest.content,view.current_resolution?.content);}
  }
  return s;
 }
 try{
  out.checkpoint='preflight';await io.identity();baseline=await io.snapshot();out.before=summary(baseline,null);io.save(out);
  accounts=await io.login(event);check('Five unique authenticated identities',5,new Set(Object.values(accounts).map(a=>a.id)).size);
  for(const [key,[email,role]]of Object.entries(ACCOUNTS)){
   const row=baseline.rows.users.find(u=>u.id===accounts[key]?.id);
   ensure(row&&row.email===email&&row.role===role&&row.status==='ACTIVE','ACCOUNT_IDENTITY');
   check(key+' API identity',[row.id,role,'ACTIVE'],[accounts[key].id,accounts[key].role,accounts[key].status]);
  }
  await refresh();await pause('CREATE ONE TEST TICKET');out.approved=true;
  out.marker='[TICKET-EVIDENCE '+out.runId+']';
  ensure(!baseline.rows.tickets.some(t=>t.title?.includes(out.marker)),'DUPLICATE_RUN_MARKER');
  // Reserve persistently before the first request. Never automatically retry create.
  await io.reserve(out);ensure(!out.createAttempted,'CREATE_ALREADY_ATTEMPTED');out.createAttempted=true;
  event({kind:'CREATE_ATTEMPT',runId:out.runId,marker:out.marker});io.save(out);
  await request('employee','POST','/api/tickets',{title:out.marker+' Máy in văn phòng',description:'TEST: đã kiểm tra ban đầu nhưng máy in vẫn không đưa giấy ra. Cần IT hỗ trợ.'},201);
  ensure(out.ticketId!==null,'CREATE_RESULT_UNKNOWN_STOP_NO_RETRY');const T='/api/tickets/'+out.ticketId;
  await verify('NEW',0);check('Unassigned initially',null,state().ticket.assigned_to);
  await request(null,'GET',T,undefined,401);
  await request('other','GET',T,undefined,403);
  await request('employee','PATCH',T+'/status',{status:'IN_PROGRESS'},403);
  await request('admin','PATCH',T+'/accept',{},403);
  await request('itA','PATCH',T+'/status',{status:'IN_PROGRESS'},409);
  await request('employee','POST',T+'/rework',{solutionId:1,reason:''},400,crypto.randomUUID());
  const assignees=await request('admin','GET','/api/tickets/assignees');
  for(const actor of ['itA','itB'])ensure(assignees.assignees.some(a=>a.id===accounts[actor].id),'ACTIVE_IT_NOT_ASSIGNABLE');
  const assignmentKey=crypto.randomUUID(),assignment={assigneeId:accounts.itA.id,expectedAssigneeId:null};
  await request('employee','PATCH',T+'/assignment',assignment,403,crypto.randomUUID());
  await request('admin','PATCH',T+'/assignment',assignment,400); // missing key
  await request('admin','PATCH',T+'/assignment',assignment,200,assignmentKey);
  check('Assigned IT A',accounts.itA.id,state().ticket.assigned_to);
  check('Assignment preserves state','NEW',state().ticket.status);
  check('Assignment preserves solution',null,state().ticket.solution);
  check('Initial assignment notification',[accounts.itA.id],state().ticket_notifications.filter(n=>n.type==='ASSIGNMENT').map(n=>n.recipient_id));
  const replay=await request('admin','PATCH',T+'/assignment',assignment,200,assignmentKey,{unchanged:true});check('Assignment replay',true,replay.replayed);
  await request('admin','PATCH',T+'/assignment',{...assignment,assigneeId:accounts.itB.id},409,assignmentKey);
  await request('itB','PATCH',T+'/accept',{},403);
  await request('itA','PATCH',T+'/accept',{});await verify('RECEIVED',0);
  await request('itA','PATCH',T+'/status',{status:'IN_PROGRESS'});await verify('IN_PROGRESS',0);
  await request('admin','PATCH',T+'/status',{status:'RESOLVED',solution:'TEST forbidden admin solution'},403);
  await request('itA','PATCH',T+'/status',{status:'RESOLVED',solution:''},400);
  await request('itA','PATCH',T+'/status',{status:'RESOLVED',solution:'TEST v1: kiểm tra đúng máy in và hàng đợi in, thử một bản in.'});
  const v1=(await verify('RESOLVED',1)).ticket_solutions[0];check('Version 1 author',accounts.itA.id,v1.author_id);check('Version 1 number',1,v1.version);check('Version 1 provenance','IT_SUBMISSION',v1.source);
  await pause('REVIEW SOLUTION V1');
  const reworkKey=crypto.randomUUID(),rework={solutionId:v1.id,reason:'TEST: bản in vẫn chưa ra sau khi thử giải pháp đầu.'};
  await request('other','POST',T+'/confirm',{solutionId:v1.id},403,crypto.randomUUID());
  await request('itA','POST',T+'/confirm',{solutionId:v1.id},403,crypto.randomUUID());
  await request('admin','POST',T+'/confirm',{solutionId:v1.id},403,crypto.randomUUID());
  await request('admin','PATCH',T+'/status',{status:'CLOSED'},409);
  await request('employee','POST',T+'/rework',{solutionId:v1.id,reason:' '},400,crypto.randomUUID());
  await request('employee','POST',T+'/rework',rework,200,reworkKey);await verify('IN_PROGRESS',1);
  check('Rework tied to v1',[v1.id,accounts.employee.id,'REWORK',rework.reason],
   [state().ticket_feedback[0].solution_id,state().ticket_feedback[0].actor_id,state().ticket_feedback[0].type,state().ticket_feedback[0].reason]);
  check('Rework keeps IT A',accounts.itA.id,state().ticket.assigned_to);check('Rework keeps solution',v1.content,state().ticket.solution);
  const rr=await request('employee','POST',T+'/rework',rework,200,reworkKey,{unchanged:true});check('Rework replay',true,rr.replayed);
  await request('employee','POST',T+'/rework',{...rework,reason:'TEST changed payload with already used key'},409,reworkKey);
  const recipients=[accounts.itA.id,...baseline.rows.users.filter(u=>u.role==='ADMIN'&&u.status==='ACTIVE').map(u=>u.id)].sort((a,b)=>a-b);
  check('Rework notification recipients',recipients,state().ticket_notifications.filter(n=>n.type==='EMPLOYEE_REWORK').map(n=>n.recipient_id).sort((a,b)=>a-b));
  for(const actor of ['itA','admin']){
   const ns=await request(actor,'GET','/api/notifications?limit=100');ensure(ns.notifications.some(n=>n.ticket_id===out.ticketId&&n.type==='EMPLOYEE_REWORK'),'NOTIFICATION_MISSING');
   ensure(ns.notifications.every(n=>current.rows.ticket_notifications.some(r=>r.id===n.id&&r.recipient_id===accounts[actor].id)),'NOTIFICATION_PRIVACY');
   const listed=(await request(actor,'GET','/api/tickets')).tickets;const t=listed.find(r=>r.id===out.ticketId);ensure(t&&Boolean(t.needs_rework),'REWORK_FLAG_MISSING');
   const firstNormal=listed.findIndex(r=>!Number(r.needs_rework));ensure(firstNormal<0||listed.findIndex(r=>r.id===out.ticketId)<firstNormal,'REWORK_ORDER');
  }
  await request('employee','GET','/api/notifications',undefined,403);
  const note=state().ticket_notifications.find(n=>n.recipient_id===accounts.itA.id);
  await request('itB','PATCH','/api/notifications/'+note.id+'/read',{},404);
  await pause('REVIEW REWORK AND HANDOFF');
  await request('admin','PATCH',T+'/assignment',{assigneeId:accounts.itB.id,expectedAssigneeId:null},409,crypto.randomUUID());
  await request('admin','PATCH',T+'/assignment',{assigneeId:accounts.itB.id,expectedAssigneeId:accounts.itA.id},200,crypto.randomUUID());
  check('Transfer assigned IT B',accounts.itB.id,state().ticket.assigned_to);check('Transfer keeps status','IN_PROGRESS',state().ticket.status);check('Transfer keeps solution',v1.content,state().ticket.solution);
  check('Assignment recipients',[accounts.itA.id,accounts.itB.id],state().ticket_notifications.filter(n=>n.type==='ASSIGNMENT').map(n=>n.recipient_id));
  await request('itA','PATCH',T+'/status',{status:'RESOLVED',solution:'TEST former IT forbidden'},403);
  await request('itB','PATCH',T+'/status',{status:'RESOLVED',solution:'TEST v2: kiểm tra kết nối mạng máy in và thử bản in sau khi khắc phục kết nối.'});
  const v2=(await verify('RESOLVED',2)).ticket_solutions[1];check('Version 2 author',accounts.itB.id,v2.author_id);check('Version 2 number',2,v2.version);check('Version 2 provenance','IT_SUBMISSION',v2.source);check('Version 1 preserved',v1,state().ticket_solutions[0]);
  await request('employee','POST',T+'/rework',rework,409,reworkKey);
  await pause('CONFIRM V2 CONCURRENT REQUESTS');
  // Both requests are started before awaiting either. Distinct keys, same version.
  const before=await refresh(),keys=[crypto.randomUUID(),crypto.randomUUID()];
  const specs=keys.map(key=>({actor:'employee',role:accounts.employee.role,actorId:accounts.employee.id,method:'POST',path:T+'/confirm',request:{solutionId:v2.id},key,source:source(T+'/confirm')}));
  event({kind:'CONCURRENCY_START',requests:specs});
  const settled=await Promise.allSettled(specs.map(async spec=>{const start=performance.now();const response=await io.call(spec.actor,spec.method,spec.path,spec.request,spec.key);const result={...spec,status:response.status,response:response.body,elapsedMs:performance.now()-start};event({kind:'CONCURRENCY_HTTP',...result});return result;}));
  ensure(settled.every(r=>r.status==='fulfilled'),'CONCURRENCY_HTTP_INDETERMINATE');
  const replies=settled.map(r=>r.value),after=await refresh();event({kind:'CONCURRENCY_SQL',before:summary(before,out.ticketId),after:summary(after,out.ticketId)});
  check('Concurrency status multiset',[200,409],replies.map(r=>r.status).sort());
  // Reconstruct the only permitted delta. No separate sequential snapshot is
  // attributed to the losing request while the successful request is in flight.
  const a=ticketState(after,out.ticketId),b=ticketState(before,out.ticketId);
  check('One confirm feedback',b.ticket_feedback.length+1,a.ticket_feedback.length);check('One close history',b.ticket_history.length+1,a.ticket_history.length);
  const expected=structuredClone(before),newFeedback=a.ticket_feedback.filter(r=>!b.ticket_feedback.some(x=>x.id===r.id)),newHistory=a.ticket_history.filter(r=>!b.ticket_history.some(x=>x.id===r.id));
  ensure(newFeedback.length===1&&newHistory.length===1&&newFeedback[0].type==='CONFIRM'&&newFeedback[0].solution_id===v2.id&&newFeedback[0].actor_id===accounts.employee.id&&newFeedback[0].history_id===newHistory[0].id,'CONCURRENCY_DELTA');
  check('Close history transition',['RESOLVED','CLOSED',accounts.employee.id],[newHistory[0].old_status,newHistory[0].new_status,newHistory[0].actor_id]);
  const winner=replies.find(r=>r.status===200);check('Winning key persisted',winner.key,newFeedback[0].request_key);
  const et=expected.rows.tickets.find(t=>t.id===out.ticketId);et.status='CLOSED';et.updated_at=a.ticket.updated_at;
  expected.rows.ticket_feedback.push(...newFeedback);expected.rows.ticket_history.push(...newHistory);same(expected,after);
  event({kind:'CONCURRENCY_ISOLATION',loserHasNoAdditionalRows:true,note:'Joint before/after snapshot; success delta accounts for all changes. No isolated snapshot claimed for simultaneous loser.'});
  current=after;await verify('CLOSED',2);
  await request('employee','POST',T+'/confirm',{solutionId:v2.id},409,crypto.randomUUID());
  const cr=await request('employee','POST',T+'/confirm',{solutionId:v2.id},200,winner.key,{unchanged:true});check('Closed confirm replay',true,cr.replayed);
  await request('admin','PATCH',T+'/assignment',{assigneeId:accounts.itA.id,expectedAssigneeId:accounts.itB.id},409,crypto.randomUUID());
  current=await refresh();const final=state();
  check('One new Ticket',1,current.rows.tickets.length-baseline.rows.tickets.length);
  check('Expected final counts',[9,2,2,2,3+baseline.rows.users.filter(u=>u.role==='ADMIN'&&u.status==='ACTIVE').length],
   [final.ticket_history.length,final.ticket_solutions.length,final.ticket_feedback.length,final.ticket_assignments.length,final.ticket_notifications.length]);
  check('Final assignee',accounts.itB.id,final.ticket.assigned_to);
  out.after=summary(current,out.ticketId);out.existingRowsPreserved=true;out.schemaUnchanged=true;out.status='COMPLETE_EXECUTION_NOT_GRADED';
 }catch(error){
  out.status=out.writeAttempted||out.createAttempted?'PARTIAL':'STOPPED';out.safeCode=error.safeCode||'TICKET_EVIDENCE_IO_OR_DEPENDENCY_FAILURE';
  // Read-only diagnosis, never replay the failed request or compensate writes.
  if(baseline)try{const after=await io.snapshot();
   if(out.createAttempted&&!out.ticketId){
    const matches=after.rows.tickets.filter(t=>t.title===out.marker+' Máy in văn phòng'&&t.created_by===accounts?.employee?.id);
    if(matches.length===1){out.ticketId=matches[0].id;out.ticketCode=matches[0].code;event({kind:'TICKET_IDENTIFIED_READ_ONLY_AFTER_ERROR',ticketId:out.ticketId,ticketCode:out.ticketCode});}
    else out.createOutcome=matches.length?'MULTIPLE_MATCHES_STOP':'NOT_OBSERVED_NO_RETRY';
   }
   out.after=summary(after,out.ticketId);preserved(baseline,after,out.ticketId);out.existingRowsPreserved=true;out.schemaUnchanged=true;
  }catch{out.preservationVerification='NOT_VERIFIED';}
  event({kind:'STOP',checkpoint:out.checkpoint,status:out.status,safeCode:out.safeCode,ticketId:out.ticketId,createAttempted:out.createAttempted});
 }finally{out.finishedAt=new Date().toISOString();io.save(out);}
 return out;
}

// Live adapter: never invoked by importing or by the pure workflow unit tests.
async function run(){
 const x=require('./rag-evidence.cjs'),out=newReport(),secrets=[],tokens={},passwords={};
 let pool,server,reportFile,journalFile,guardToken;
 const oldJwt=process.env.JWT_SECRET,oldExpiry=process.env.JWT_EXPIRES_IN;
 const cleaned=value=>sanitize(value,secrets);
 const save=()=>{if(reportFile)fs.writeFileSync(reportFile,JSON.stringify(cleaned(out),null,2),{mode:0o600});};
 const journal=e=>{if(journalFile)fs.appendFileSync(journalFile,JSON.stringify(cleaned({...e,at:new Date().toISOString()}))+'\n');};
 try{
  const relative=x.save(out,secrets);reportFile=path.join(ROOT,relative);journalFile=reportFile.replace(/\.json$/,'.progress.jsonl');fs.writeFileSync(journalFile,'',{flag:'wx',mode:0o600});
  const reservation=path.join(path.dirname(reportFile),'ticket-evidence-active.json');
  ensure(!fs.existsSync(reservation),'PREVIOUS_TICKET_RUN_REQUIRES_REVIEW');
  out.checkpoint='hidden_test_credentials';console.log(JSON.stringify({database:DATABASE,scope:out.scope,report:relative,mainAccessed:false,plan:'ONE new Ticket, existing users, no RAG/KB writes'}));
  const user=(await x.prompt('MySQL TEST user (not root/MAIN): ')).trim();guard(DATABASE,user);
  const password=await x.prompt('MySQL TEST password (hidden): ',true);ensure(password.length>0,'EMPTY_TEST_PASSWORD');secrets.push(password);
  for(const [actor,[email]]of Object.entries(ACCOUNTS)){passwords[actor]=await x.prompt('Website '+email+' password (hidden): ',true);ensure(passwords[actor].length>0,'EMPTY_WEBSITE_PASSWORD');secrets.push(passwords[actor]);}
  out.checkpoint='test_connection';
  const mysql=require('mysql2/promise');pool=mysql.createPool({host:'127.0.0.1',port:3306,user,password,database:DATABASE,charset:'utf8mb4',dateStrings:true,timezone:'Z',connectionLimit:4,connectTimeout:5000,multipleStatements:false});
  const target=async c=>{const [[row]]=await c.query('SELECT DATABASE() AS db,CURRENT_USER() AS account');identity(row,user);};
  await target(pool);
  // Reject grants outside the exact TEST schema, global privileges and roles.
  const [grants]=await pool.query('SHOW GRANTS FOR CURRENT_USER');verifyGrants(grants);out.testPrivileges='EXACT_20_TABLE_PRIVILEGES';
  const deployment=require('./ticket-deployment.cjs');ensure((await deployment.inspect(pool)).complete,'TEST_SCHEMA_INCOMPLETE');
  const schema=async c=>{const result={};for(const table of TABLES){const [[row]]=await c.query('SHOW CREATE TABLE `'+table+'`');result[table]=deployment.stripCounter(row['Create Table']);}return result;};
  const snapshot=async()=>{const c=await pool.getConnection();try{await target(c);await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
   const rows={};for(const table of TABLES)rows[table]=(await c.query('SELECT * FROM `'+table+'` ORDER BY id'))[0];const structure=await schema(c);await c.commit();return {rows,schema:structure};
  }catch(e){await c.rollback();throw e;}finally{c.release();}};
  const dbPath=require.resolve('../src/config/db'),envPath=require.resolve('../src/config/env');
  ensure(!require.cache[dbPath]&&!require.cache[require.resolve('../src/models/userModel')],'FRESH_TEST_PROCESS_REQUIRED');
  require.cache[envPath]={exports:{}};require.cache[dbPath]={exports:pool}; // real TEST pool, no identity injection
  process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.JWT_EXPIRES_IN='1h';secrets.push(process.env.JWT_SECRET);
  guardToken=crypto.randomBytes(32).toString('hex');secrets.push(guardToken);
  const express=require('express'),app=express();app.use(express.json({limit:'16kb'}));
  const permits=new Map();
  app.use((req,res,next)=>{const key=req.method+' '+req.path;if(req.get('X-Evidence-Guard')!==guardToken||!permits.get(key))return res.status(403).json({success:false,code:'EVIDENCE_ROUTE_GUARD'});next();});
  app.use('/api/auth',require('../src/routes/authRoutes'));app.use('/api/tickets',require('../src/routes/ticketRoutes'));app.use('/api/notifications',require('../src/routes/notificationRoutes'));app.use(require('../src/middleware/errorMiddleware'));
  server=await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.once('error',reject);});
  const origin='http://127.0.0.1:'+server.address().port;out.httpOrigin=origin;out.gitSha=require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim();
  out.sourceHashes=Object.fromEntries(['backend/tools/ticket-evidence-lab.cjs','backend/src/routes/ticketRoutes.js','backend/src/controllers/ticketController.js','backend/src/models/ticketModel.js','backend/src/models/ticketFeedbackModel.js','backend/src/models/ticketAssignmentModel.js','backend/src/models/notificationModel.js'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex')]));
  let authorized=false,createSent=false;
  async function call(actor,method,route,body,key){
   await target(pool);
   ensure(route.startsWith('/api/')&&!route.includes('..')&&!route.includes('#'),'HTTP_PATH_GUARD');
   if(method!=='GET'&&route!=='/api/auth/login')ensure(authorized,'WRITE_CONFIRMATION_REQUIRED');
   if(method==='POST'&&route==='/api/tickets'){ensure(!createSent,'CREATE_ALREADY_SENT');createSent=true;}
   const permit=method+' '+route.split('?')[0];permits.set(permit,(permits.get(permit)||0)+1);
   try{const r=await fetch(origin+route,{method,redirect:'error',headers:{'Content-Type':'application/json','X-Evidence-Guard':guardToken,...(tokens[actor]?{Authorization:'Bearer '+tokens[actor]}:{}),...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
    const data=await r.json();return {status:r.status,body:data};
   }finally{permits.set(permit,permits.get(permit)-1);}
  }
  await execute({identity:()=>target(pool),snapshot,journal,save,
   confirm:async label=>{console.log(JSON.stringify({checkpoint:label,report:relative,ticketId:out.ticketId,review:'Inspect report/journal before continuing'}));save();const ok=await x.prompt('Type '+label+' to continue (anything else stops): ')===label;if(label==='CREATE ONE TEST TICKET'&&ok)authorized=true;return ok;},
   reserve:async()=>fs.writeFileSync(reservation,JSON.stringify({runId:out.runId,report:relative,database:DATABASE,warning:'Do not rerun; inspect report and approve recovery separately'}),{flag:'wx',mode:0o600}),
   login:async event=>{const actors={};for(const [actor,[email,role]]of Object.entries(ACCOUNTS)){
    const start=performance.now(),r=await call(actor,'POST','/api/auth/login',{email,password:passwords[actor]});
    if(typeof r.body.token==='string'){tokens[actor]=r.body.token;secrets.push(r.body.token);}passwords[actor]='';
    event({kind:'HTTP_LOGIN',actor,method:'POST',path:'/api/auth/login',status:r.status,expectedStatus:200,elapsedMs:performance.now()-start,response:{success:r.body.success,user:r.body.user},source:source('/api/auth/login')});
    ensure(r.status===200&&tokens[actor]&&r.body.user?.role===role,'REAL_LOGIN_FAILED');
    const me=await call(actor,'GET','/api/auth/me');event({kind:'HTTP_ME',actor,method:'GET',path:'/api/auth/me',status:me.status,response:me.body,source:source('/api/auth/me')});
    ensure(me.status===200&&me.body.user?.id===r.body.user.id,'AUTH_ME_MISMATCH');actors[actor]=me.body.user;
   }return actors;},call},out);
 }catch(e){out.status=out.createAttempted?'PARTIAL':'STOPPED';out.safeCode=e.safeCode||'TICKET_PREFLIGHT_OR_REPORT_IO_FAILED';out.finishedAt=new Date().toISOString();save();}
 finally{
  try{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(pool)await pool.end();}catch{out.cleanup='FAILED';out.status=out.createAttempted?'PARTIAL':'STOPPED';}
  if(oldJwt===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldJwt;
  if(oldExpiry===undefined)delete process.env.JWT_EXPIRES_IN;else process.env.JWT_EXPIRES_IN=oldExpiry;
  save();secrets.fill('');for(const key of Object.keys(tokens))tokens[key]='';for(const key of Object.keys(passwords))passwords[key]='';
  console.log(JSON.stringify({status:out.status,report:reportFile?path.relative(ROOT,reportFile):null,ticketId:out.ticketId,safeCode:out.safeCode,mainAccessed:false}));
  if(out.status!=='COMPLETE_EXECUTION_NOT_GRADED')process.exitCode=1;
 }
}
module.exports={DATABASE,TABLES,ACCOUNTS,guard,identity,verifyGrants,sanitize,ticketState,summary,preserved,consistency,newReport,execute,run};

// Read-only diagnosis; deliberately independent of execute()/run() and their reservation.
async function diagnoseAccounts(io,record=()=>{}){
 const results=[];
 for(const [actor,[email,role]]of Object.entries(ACCOUNTS)){
  const result={actor,email,expectedRole:role,accountExists:false,credentialCheck:'NOT_RUN',httpAuthentication:'NOT_RUN'};
  let entry;
  try{
   const rows=await io.find(email),row=rows.length===1?rows[0]:null;
   result.accountExists=Boolean(row);
   if(row)Object.assign(result,{id:row.id,role:row.role,status:row.status,roleMatches:row.role===role,
    knownIdMatches:actor==='admin'?row.id===5:null,storedBcryptFormat:require('./rag-evidence-lab.cjs').storedBcryptFormat(row.password)});
   entry=await io.candidate(email);
   const valid=typeof entry.first==='string'&&entry.first.length>0&&Buffer.byteLength(entry.first,'utf8')<=72;
   if(!valid||entry.first!==entry.repeat){result.diagnosis=valid?'HIDDEN_ENTRIES_DIFFER':'CANDIDATE_OUTSIDE_LOGIN_CONTRACT';result.credentialCheck='INPUT_REJECTED';}
   else{
    if(row&&result.storedBcryptFormat){result.credentialCheck=await io.compare(entry.first,row.password)?'MATCH':'NO_MATCH';}
    result.diagnosis=!rows.length?'ACCOUNT_NOT_FOUND':!row?'DUPLICATE_ACCOUNT_UNEXPECTED':row.status!=='ACTIVE'?'ACCOUNT_INACTIVE':row.role!==role?'ACCOUNT_ROLE_MISMATCH':result.knownIdMatches===false?'ACCOUNT_ID_MISMATCH':!result.storedBcryptFormat?'STORED_BCRYPT_FORMAT_INVALID':result.credentialCheck==='NO_MATCH'?'PASSWORD_MISMATCH':'CANDIDATE_MATCHES';
    try{
     const http=await io.http(email,entry.first);result.http=http;
     const eligible=Boolean(row&&row.status==='ACTIVE'&&result.credentialCheck==='MATCH');
     const idMatches=http.loginStatus===200&&http.meStatus===200&&http.loginUser?.id===row?.id&&http.meUser?.id===row?.id
      &&http.loginUser?.email===email&&http.meUser?.email===email&&http.loginUser?.role===row?.role&&http.meUser?.role===row?.role&&http.meUser?.status==='ACTIVE';
     if(eligible&&idMatches){result.httpAuthentication='VERIFIED';if(result.diagnosis==='CANDIDATE_MATCHES')result.diagnosis='LOGIN_VERIFIED';}
     else if(!eligible&&http.loginStatus===401)result.httpAuthentication='EXPECTED_REJECTION_OBSERVED';
     else{result.httpAuthentication='FAILED';result.underlyingDiagnosis=result.diagnosis;result.diagnosis='HTTP_AUTH_FAILURE';}
    }catch{result.httpAuthentication='FAILED';result.underlyingDiagnosis=result.diagnosis;result.diagnosis='HTTP_AUTH_FAILURE';}
   }
  }catch(error){if(error.message==='CANCELLED')throw error;result.diagnosis='ACCOUNT_DIAGNOSIS_FAILURE';}
  finally{if(entry){entry.first='';entry.repeat='';}}
  results.push(result);record(result);
 }
 return results;
}
function readFailure(id){
 ensure(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id||''),'INVALID_FAILURE_REPORT_ID');
 const file=path.join(ROOT,'backend/.cache/rag-evidence',id+'.json'),bytes=fs.readFileSync(file),report=JSON.parse(bytes);
 ensure(report.database===DATABASE&&report.scope==='REAL_HTTP_AUTH_MYSQL_TEST_TICKET','EXACT_TICKET_FAILURE_REPORT_REQUIRED');
 ensure(report.status==='STOPPED'&&report.safeCode==='REAL_LOGIN_FAILED'&&report.createAttempted===false&&report.writeAttempted===false&&report.ticketId===null,'PREFLIGHT_LOGIN_FAILURE_REQUIRED');
 return {report,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
function reservationState(){
 const file=path.join(ROOT,'backend/.cache/rag-evidence/ticket-evidence-active.json');
 if(!fs.existsSync(file))return {exists:false,action:'NO_RESERVATION_TO_REMOVE'};
 const bytes=fs.readFileSync(file);return {exists:true,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),action:'PRESERVE_REVIEW_BEFORE_TICKET_RUN'};
}
function diagnosticReadOnly(connection){
 const allowed=new Set(['SELECT id,email,role,status,password FROM users WHERE email = ?',
  'SELECT id, name, email, password, role, status FROM users WHERE email = ? LIMIT 1',
  'SELECT id, name, email, role, status FROM users WHERE id = ? LIMIT 1']);
 return {execute(sql,args){ensure(allowed.has(sql),'DIAGNOSIS_SELECT_ONLY');return connection.execute(sql,args);}};
}
async function runDiagnosis(id){
 const x=require('./rag-evidence.cjs'),secrets=[],out={runId:crypto.randomUUID(),scope:'READ_ONLY_FIVE_TEST_ACCOUNTS_REAL_HTTP',database:DATABASE,status:'RUNNING',mainAccessed:false,writesPerformed:false,accounts:[],startedAt:new Date().toISOString()};
 let c,server,before,after,file;
 const oldJwt=process.env.JWT_SECRET,oldExpiry=process.env.JWT_EXPIRES_IN;
 const save=()=>{if(file)fs.writeFileSync(path.join(ROOT,file),JSON.stringify(sanitize(out,secrets),null,2),{mode:0o600});};
 const snapshot=async()=>{
  await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  try{const rows={},schema={};for(const table of TABLES){rows[table]=(await c.query('SELECT * FROM `'+table+'` ORDER BY id'))[0];schema[table]=(await c.query('SHOW CREATE TABLE `'+table+'`'))[0][0]['Create Table'];}await c.commit();return {rows,schema};}
  catch(e){await c.rollback();throw e;}
 };
 try{
  const failed=readFailure(id);out.failureReportId=id;out.failureReportSha256=failed.sha256;out.reservationBefore=reservationState();
  out.historicalEvidence={createAttempted:failed.report.createAttempted,writeAttempted:failed.report.writeAttempted,existingRowsPreserved:failed.report.existingRowsPreserved,schemaUnchanged:failed.report.schemaUnchanged};
  out.historicalComparison='Failure report contains counts, not full row/schema digests. New before/after comparison covers diagnosis only.';
  file=x.save(out,secrets);
  const user=(await x.prompt('MySQL TEST user (not root/MAIN): ')).trim();guard(DATABASE,user);
  const password=await x.prompt('MySQL TEST password (hidden): ',true);ensure(password.length>0,'EMPTY_TEST_PASSWORD');secrets.push(password);
  c=await require('mysql2/promise').createConnection({host:'127.0.0.1',port:3306,user,password,database:DATABASE,dateStrings:true,timezone:'Z',charset:'utf8mb4',multipleStatements:false,connectTimeout:5000});
  const target=async()=>{const [[row]]=await c.query('SELECT DATABASE() AS db,CURRENT_USER() AS account');identity(row,user);};await target();
  await c.query('SET SESSION TRANSACTION READ ONLY');await c.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  verifyGrants((await c.query('SHOW GRANTS FOR CURRENT_USER'))[0]);ensure((await require('./ticket-deployment.cjs').inspect(c)).complete,'TEST_SCHEMA_INCOMPLETE');
  before=await snapshot();out.beforeCounts=Object.fromEntries(TABLES.map(t=>[t,before.rows[t].length]));
  out.countsMatchFailure=TABLES.every(t=>failed.report.before?.counts?.[t]===before.rows[t].length);
  const dbPath=require.resolve('../src/config/db'),envPath=require.resolve('../src/config/env');
  ensure(!require.cache[dbPath]&&!require.cache[require.resolve('../src/models/userModel')],'FRESH_DIAGNOSIS_PROCESS_REQUIRED');
  const readPool=diagnosticReadOnly(c);require.cache[envPath]={exports:{}};require.cache[dbPath]={exports:readPool};
  process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.JWT_EXPIRES_IN='10m';secrets.push(process.env.JWT_SECRET);
  const guardToken=crypto.randomBytes(32).toString('hex');secrets.push(guardToken);
  const app=require('express')();app.use(require('express').json({limit:'16kb'}));
  app.use((req,res,next)=>{if(req.get('X-Evidence-Guard')!==guardToken||!((req.method==='POST'&&req.path==='/api/auth/login')||(req.method==='GET'&&req.path==='/api/auth/me')))return res.status(403).json({success:false,code:'READ_ONLY_DIAGNOSIS_ROUTE_GUARD'});next();});
  app.use('/api/auth',require('../src/routes/authRoutes'));app.use(require('../src/middleware/errorMiddleware'));
  server=await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.once('error',reject);});
  const origin='http://127.0.0.1:'+server.address().port;out.httpOrigin=origin;
  const safeUser=u=>u?{id:u.id,email:u.email,role:u.role,status:u.status}:null;
  out.accounts=await diagnoseAccounts({
   find:async email=>{await target();return (await readPool.execute('SELECT id,email,role,status,password FROM users WHERE email = ?',[email]))[0];},
   candidate:async email=>{console.log(JSON.stringify({account:email,mode:'CHECK_ONLY_NO_RESET',instruction:'Enter current website password twice; not the MySQL password.'}));const first=await x.prompt('Website '+email+' password (hidden): ',true);secrets.push(first);const repeat=await x.prompt('Repeat website password (hidden): ',true);secrets.push(repeat);return {first,repeat};},
   compare:require('bcrypt').compare,
   http:async(email,password)=>{
    const start=performance.now();const login=await fetch(origin+'/api/auth/login',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Evidence-Guard':guardToken},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(15000)}),body=await login.json();
    const result={method:'POST',path:'/api/auth/login',loginStatus:login.status,loginUser:safeUser(body.user),meStatus:null,source:['src/controllers/authController.js:login','src/middleware/authMiddleware.js:authenticate','src/models/userModel.js:findByEmail/findById']};
    if(typeof body.token==='string'){secrets.push(body.token);const me=await fetch(origin+'/api/auth/me',{redirect:'error',headers:{Authorization:'Bearer '+body.token,'X-Evidence-Guard':guardToken},signal:AbortSignal.timeout(15000)});result.meStatus=me.status;result.meUser=safeUser((await me.json()).user);result.meMethod='GET';result.mePath='/api/auth/me';}
    result.elapsedMs=performance.now()-start;return result;
   }
  },result=>{out.accounts.push(result);save();console.log(JSON.stringify({actor:result.actor,diagnosis:result.diagnosis,httpStatus:result.http?.loginStatus??null}));});
  out.status='DIAGNOSIS_COMPLETE';out.allLoginsVerified=out.accounts.every(a=>a.diagnosis==='LOGIN_VERIFIED');
 }catch(e){out.status='BLOCKED';out.safeCode=/^[A-Z0-9_]{3,90}$/.test(e.safeCode||'')?e.safeCode:'READ_ONLY_LOGIN_DIAGNOSIS_FAILED';}
 finally{
  try{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}catch{out.status='BLOCKED';out.safeCode='HTTP_CLEANUP_FAILED';}
  if(c&&before)try{after=await snapshot();out.dataUnchanged=TABLES.every(t=>digest(before.rows[t])===digest(after.rows[t]));out.schemaUnchanged=digest(before.schema)===digest(after.schema);out.afterCounts=Object.fromEntries(TABLES.map(t=>[t,after.rows[t].length]));ensure(out.dataUnchanged&&out.schemaUnchanged,'DIAGNOSIS_DATA_OR_SCHEMA_CHANGED');}catch(e){out.status='BLOCKED';out.safeCode=e.safeCode||'PRESERVATION_NOT_VERIFIED';}
  if(c)try{await c.end();}catch{out.status='BLOCKED';out.safeCode='CONNECTION_CLEANUP_FAILED';}
  if(oldJwt===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldJwt;if(oldExpiry===undefined)delete process.env.JWT_EXPIRES_IN;else process.env.JWT_EXPIRES_IN=oldExpiry;
  try{out.reservationAfter=reservationState();out.reservationUnchanged=digest(out.reservationBefore)===digest(out.reservationAfter);if(out.reservationBefore)ensure(out.reservationUnchanged,'RESERVATION_CHANGED');if(out.failureReportSha256)ensure(readFailure(id).sha256===out.failureReportSha256,'FAILURE_REPORT_CHANGED');}catch(e){out.status='BLOCKED';out.safeCode=e.safeCode||'LOCAL_EVIDENCE_CHECK_FAILED';}
  out.finishedAt=new Date().toISOString();if(!file)file=x.save(out,secrets);else save();secrets.fill('');
  console.log(JSON.stringify({status:out.status,report:file,allLoginsVerified:out.allLoginsVerified,mainAccessed:false,writesPerformed:false,safeCode:out.safeCode}));if(out.status!=='DIAGNOSIS_COMPLETE')process.exitCode=1;
 }
}
Object.assign(module.exports,{diagnoseAccounts,readFailure,reservationState,diagnosticReadOnly,runDiagnosis});

function readResetDiagnosis(id){
 ensure(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id||''),'INVALID_DIAGNOSIS_ID');
 const bytes=fs.readFileSync(path.join(ROOT,'backend/.cache/rag-evidence',id+'.json')),r=JSON.parse(bytes);
 ensure(r.database===DATABASE&&r.scope==='READ_ONLY_FIVE_TEST_ACCOUNTS_REAL_HTTP'&&r.status==='DIAGNOSIS_COMPLETE'&&r.mainAccessed===false&&r.writesPerformed===false&&r.dataUnchanged===true&&r.schemaUnchanged===true,'VERIFIED_DIAGNOSIS_REQUIRED');
 ensure(Array.isArray(r.accounts)&&r.accounts.length===5,'FIVE_DIAGNOSED_ACCOUNTS_REQUIRED');
 for(const [i,[actor,[email,role]]]of Object.entries(ACCOUNTS).entries()){
  const matches=r.accounts.filter(a=>a.actor===actor);ensure(matches.length===1&&matches[0].id===i+1&&matches[0].email===email&&matches[0].role===role&&matches[0].status==='ACTIVE','DIAGNOSIS_ACCOUNT_MISMATCH');
 }
 return {report:r,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
function selectResetAccounts(input){
 const keys=input.trim()==='ALL'?Object.keys(ACCOUNTS):input.trim().split(/[\s,]+/);
 ensure(keys.length>0&&new Set(keys).size===keys.length&&keys.every(k=>Object.hasOwn(ACCOUNTS,k)),'INVALID_ACCOUNT_SELECTION');return keys;
}
async function resetFiveTarget(c,user,lock=false){
 const [[who]]=await c.query('SELECT DATABASE() AS db,CURRENT_USER() AS account');identity(who,user);
 const [rows]=await c.execute('SELECT * FROM users WHERE id IN (1,2,3,4,5) ORDER BY id'+(lock?' FOR UPDATE':''));
 ensure(rows.length===5,'FIVE_TEST_ACCOUNTS_REQUIRED');
 for(const [i,[actor,[email,role]]]of Object.entries(ACCOUNTS).entries()){
  const r=rows[i];ensure(r.id===i+1&&r.email===email&&r.role===role&&r.status==='ACTIVE','EXACT_FIVE_ACCOUNT_IDENTITY');
 }
 return rows;
}
async function resetSelectedAccounts({connection:c,user,selected,candidates,state,confirm,verifyHttp,freshConnection,schema,notify=()=>{},bcrypt=require('bcrypt')}){
 const common=require('./rag-evidence-lab.cjs');guard(DATABASE,user);state.transaction='NOT_STARTED';state.httpAfterCommit=[];
 ensure(Array.isArray(selected)&&selected.length>0&&new Set(selected).size===selected.length&&selected.every(k=>Object.hasOwn(ACCOUNTS,k)),'INVALID_ACCOUNT_SELECTION');
 const original=await resetFiveTarget(c,user),keys=Object.keys(ACCOUNTS),ids=selected.map(k=>keys.indexOf(k)+1),generated={};
 const values=selected.map(k=>candidates[k]);ensure(values.every(v=>typeof v==='string'&&!common.newPasswordReason(v,v,null))&&new Set(values).size===values.length,'NEW_CREDENTIAL_REQUIREMENTS');
 for(const [i,key]of keys.entries()){
  ensure(typeof candidates[key]==='string'&&candidates[key].length>0&&Buffer.byteLength(candidates[key],'utf8')<=72,'ALL_FIVE_CANDIDATES_REQUIRED');
  const matches=await bcrypt.compare(candidates[key],original[i].password);
  if(selected.includes(key)){
   ensure(!matches,'NEW_CREDENTIAL_REUSED');generated[key]=await bcrypt.hash(candidates[key],12);
   ensure(await bcrypt.compare(candidates[key],generated[key]),'GENERATED_BCRYPT_CHECK_FAILED');
  }else ensure(matches,'UNSELECTED_CURRENT_PASSWORD_NOT_VERIFIED');
 }
 const before=await common.resetPreservedSnapshot(c,ids),schemaBefore=await schema(c);
 state.selected=selected.map(k=>({actor:k,id:keys.indexOf(k)+1,email:ACCOUNTS[k][0],role:ACCOUNTS[k][1]}));state.preservationScope='EIGHT_TABLES_AND_SCHEMA; ONLY_SELECTED_PASSWORD_FIELDS_EXCLUDED; TIMESTAMPS_PRESERVED';
 ensure(await confirm(state.selected),'CANCELLED_BEFORE_UPDATE');
 await common.resetTransaction(c,state,async()=>{
  const locked=await resetFiveTarget(c,user,true);ensure(digest(locked)===digest(original),'ACCOUNTS_CHANGED_BEFORE_RESET');
  ensure(digest(await common.resetPreservedSnapshot(c,ids))===digest(before)&&digest(await schema(c))===digest(schemaBefore),'BASELINE_CHANGED_BEFORE_RESET');
  for(const key of selected){const id=keys.indexOf(key)+1;state.updateAttempted=true;
   const [r]=await c.execute("UPDATE users SET password = ?, updated_at = updated_at WHERE id = ? AND email = ? AND role = ? AND status = 'ACTIVE'",[generated[key],id,ACCOUNTS[key][0],ACCOUNTS[key][1]]);
   ensure(r.affectedRows===1,'EXPECTED_ONE_ACCOUNT_UPDATED');notify({phase:'UPDATED_IN_TRANSACTION',actor:key,id});
  }
  const stored=await resetFiveTarget(c,user);
  for(const [i,key]of keys.entries())ensure((!selected.includes(key)||stored[i].password===generated[key])&&await bcrypt.compare(candidates[key],stored[i].password),'STORED_BCRYPT_CHECK_FAILED');
  for(const [i,key]of keys.entries())await verifyHttp(c,key,candidates[key],stored[i],'BEFORE_COMMIT');
  ensure(digest(await common.resetPreservedSnapshot(c,ids))===digest(before)&&digest(await schema(c))===digest(schemaBefore),'OTHER_DATA_OR_SCHEMA_CHANGED');
  state.bcryptBeforeCommit='PASS';state.httpBeforeCommit='FIVE_VERIFIED';
 },notify);
 // No recovery UPDATE or automatic reset on post-commit failure.
 const fresh=await freshConnection(),stored=await resetFiveTarget(fresh,user);let verified=true;
 for(const [i,key]of keys.entries()){
  try{ensure((!selected.includes(key)||stored[i].password===generated[key])&&await bcrypt.compare(candidates[key],stored[i].password),'PERSISTED_BCRYPT_CHECK_FAILED');
   await verifyHttp(fresh,key,candidates[key],stored[i],'AFTER_COMMIT_NEW_TCP');state.httpAfterCommit.push({actor:key,status:'PASS'});
  }catch{verified=false;state.httpAfterCommit.push({actor:key,status:'FAIL',safeCode:'POST_COMMIT_ACCOUNT_VERIFICATION_FAILED'});}
 }
 state.otherAccountsAndBusinessDataUnchanged=digest(await common.resetPreservedSnapshot(fresh,ids))===digest(before);
 state.schemaUnchanged=digest(await schema(fresh))===digest(schemaBefore);state.bcryptCost=12;
 ensure(state.otherAccountsAndBusinessDataUnchanged&&state.schemaUnchanged,'POST_COMMIT_PRESERVATION_FAILED');ensure(verified,'POST_COMMIT_LOGIN_NOT_FULLY_VERIFIED');state.allFiveLoginsVerified=true;
}
async function runSelectedReset(id){
 const x=require('./rag-evidence.cjs'),common=require('./rag-evidence-lab.cjs'),secrets=[],candidates={};
 const out={runId:crypto.randomUUID(),scope:'SELECTED_TEST_ACCOUNT_PASSWORD_RESET',database:DATABASE,status:'PENDING',transaction:'NOT_STARTED',mainAccessed:false,checks:[],startedAt:new Date().toISOString()};
 let c,fresh,server,file,journal,authConnection;const oldJwt=process.env.JWT_SECRET,oldExpiry=process.env.JWT_EXPIRES_IN;
 const save=()=>{if(file)fs.writeFileSync(path.join(ROOT,file),JSON.stringify(sanitize(out,secrets),null,2),{mode:0o600});};
 const record=e=>{const safe=sanitize({...e,at:new Date().toISOString()},secrets);out.checks.push(safe);if(journal)fs.appendFileSync(journal,JSON.stringify(safe)+'\n');save();};
 try{
  const diagnosed=readResetDiagnosis(id);out.diagnosisId=id;out.diagnosisSha256=diagnosed.sha256;out.reservationBefore=reservationState();
  file=x.save(out,secrets);journal=path.join(ROOT,file.replace(/\.json$/,'.progress.jsonl'));fs.writeFileSync(journal,'',{flag:'wx',mode:0o600});
  const user=(await x.prompt('MySQL TEST user (not root/MAIN): ')).trim();guard(DATABASE,user);
  const dbSecret=await x.prompt('MySQL TEST password (hidden): ',true);ensure(dbSecret.length>0,'EMPTY_TEST_PASSWORD');secrets.push(dbSecret);
  const options={host:'127.0.0.1',port:3306,user,password:dbSecret,database:DATABASE,dateStrings:true,timezone:'Z',charset:'utf8mb4',multipleStatements:false,connectTimeout:5000};
  const connect=()=>require('mysql2/promise').createConnection(options);c=await connect();await resetFiveTarget(c,user);
  verifyGrants((await c.query('SHOW GRANTS FOR CURRENT_USER'))[0]);ensure((await require('./ticket-deployment.cjs').inspect(c)).complete,'TEST_SCHEMA_INCOMPLETE');
  const schema=async connection=>{const result={};for(const table of TABLES)result[table]=(await connection.query('SHOW CREATE TABLE `'+table+'`'))[0][0]['Create Table'];return result;};
  console.log(JSON.stringify({database:DATABASE,accounts:diagnosed.report.accounts.map(a=>({key:a.actor,id:a.id,email:a.email,role:a.role,diagnosis:a.diagnosis})),note:'HIDDEN_ENTRIES_DIFFER does not prove the old password is wrong. Select explicitly.'}));
  const selected=selectResetAccounts(await x.prompt('Select keys separated by spaces, or ALL (anything else stops): '));out.selection=selected;
  console.log(JSON.stringify({reset:selected.map(k=>ACCOUNTS[k][0]),unchanged:Object.keys(ACCOUNTS).filter(k=>!selected.includes(k)).map(k=>ACCOUNTS[k][0]),rules:'New passwords: >=12 Unicode characters, <=72 UTF-8 bytes, no control characters, different for each selected account and from MySQL password. Save securely.'}));
  for(const [key,[email]]of Object.entries(ACCOUNTS)){
   const changing=selected.includes(key);
   for(;;){const first=await x.prompt((changing?'NEW ':'CURRENT UNCHANGED ')+email+' password (hidden): ',true),repeat=await x.prompt('Repeat website password (hidden): ',true);secrets.push(first,repeat);
    const reason=changing?common.newPasswordReason(first,repeat,dbSecret,selected.filter(k=>Object.hasOwn(candidates,k)).map(k=>candidates[k])):first!==repeat?'CONFIRMATION_MISMATCH':!first||Buffer.byteLength(first,'utf8')>72?'CURRENT_PASSWORD_OUTSIDE_LOGIN_CONTRACT':null;
    if(reason){console.log(JSON.stringify({actor:key,status:'RETRY',reason}));continue;}candidates[key]=first;break;
   }
  }
  const dbPath=require.resolve('../src/config/db');ensure(!require.cache[dbPath]&&!require.cache[require.resolve('../src/models/userModel')],'FRESH_RESET_PROCESS_REQUIRED');
  require.cache[require.resolve('../src/config/env')]={exports:{}};authConnection=c;
  require.cache[dbPath]={exports:{execute:(sql,args)=>diagnosticReadOnly(authConnection).execute(sql,args)}};
  process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');process.env.JWT_EXPIRES_IN='10m';secrets.push(process.env.JWT_SECRET);
  const guardToken=crypto.randomBytes(32).toString('hex');secrets.push(guardToken);
  const app=require('express')();app.use(require('express').json({limit:'2kb'}));app.use((req,res,next)=>{if(req.get('X-Evidence-Guard')!==guardToken||!((req.method==='POST'&&req.path==='/api/auth/login')||(req.method==='GET'&&req.path==='/api/auth/me')))return res.status(403).json({success:false});next();});
  app.use('/api/auth',require('../src/routes/authRoutes'));app.use(require('../src/middleware/errorMiddleware'));
  server=await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.once('error',reject);});const origin='http://127.0.0.1:'+server.address().port;
  const verifyHttp=async(connection,actor,password,expected,phase)=>{
   authConnection=connection;const r=await fetch(origin+'/api/auth/login',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Evidence-Guard':guardToken},body:JSON.stringify({email:expected.email,password}),signal:AbortSignal.timeout(10000)}),login=await r.json();
   if(typeof login.token==='string')secrets.push(login.token);record({phase,actor,method:'POST',path:'/api/auth/login',status:r.status});
   ensure(r.status===200&&typeof login.token==='string'&&login.user?.id===expected.id&&login.user?.role===expected.role&&login.user?.status==='ACTIVE','REAL_HTTP_LOGIN_FAILED');
   const m=await fetch(origin+'/api/auth/me',{redirect:'error',headers:{Authorization:'Bearer '+login.token,'X-Evidence-Guard':guardToken},signal:AbortSignal.timeout(10000)}),me=await m.json();record({phase,actor,method:'GET',path:'/api/auth/me',status:m.status});
   ensure(m.status===200&&me.user?.id===expected.id&&me.user?.email===expected.email&&me.user?.role===expected.role&&me.user?.status==='ACTIVE','REAL_HTTP_IDENTITY_FAILED');
  };
  await resetSelectedAccounts({connection:c,user,selected,candidates,state:out,schema,verifyHttp,notify:record,freshConnection:async()=>{fresh=await connect();return fresh;},confirm:async targets=>{
   ensure(readResetDiagnosis(id).sha256===out.diagnosisSha256,'DIAGNOSIS_CHANGED');
   console.log(JSON.stringify({database:DATABASE,targets,action:'Only selected passwords; preserve updated_at and all other data; one transaction'}));save();
   return await x.prompt('Save passwords securely, then type RESET SELECTED TEST PASSWORDS: ')==='RESET SELECTED TEST PASSWORDS';
  }});out.status='COMPLETE';
 }catch(e){out.status=['COMMITTED','COMMIT_UNCONFIRMED','ROLLBACK_UNCONFIRMED'].includes(out.transaction)?'PARTIAL_STOP_DO_NOT_RETRY':'STOPPED';out.safeCode=/^[A-Z0-9_]{3,90}$/.test(e.safeCode||'')?e.safeCode:'SELECTED_TEST_RESET_FAILED';}
 finally{
  for(const close of [async()=>{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}},async()=>{if(fresh)await fresh.end();},async()=>{if(c)await c.end();}])try{await close();}catch{out.cleanupIssue=true;out.status='PARTIAL_STOP_DO_NOT_RETRY';}
  if(oldJwt===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldJwt;if(oldExpiry===undefined)delete process.env.JWT_EXPIRES_IN;else process.env.JWT_EXPIRES_IN=oldExpiry;
  try{out.reservationUnchanged=digest(reservationState())===digest(out.reservationBefore);if(out.reservationBefore)ensure(out.reservationUnchanged,'RESERVATION_CHANGED');if(out.diagnosisSha256)ensure(readResetDiagnosis(id).sha256===out.diagnosisSha256,'DIAGNOSIS_CHANGED');}catch(e){out.status='PARTIAL_STOP_DO_NOT_RETRY';out.safeCode=e.safeCode||'EVIDENCE_CHECK_FAILED';}
  out.finishedAt=new Date().toISOString();if(!file)file=x.save(out,secrets);else save();secrets.fill('');for(const key of Object.keys(candidates))candidates[key]='';
  console.log(JSON.stringify({status:out.status,transaction:out.transaction,report:file,allFiveLoginsVerified:out.allFiveLoginsVerified,mainAccessed:false,safeCode:out.safeCode}));if(out.status!=='COMPLETE')process.exitCode=1;
 }
}
Object.assign(module.exports,{readResetDiagnosis,selectResetAccounts,resetFiveTarget,resetSelectedAccounts,runSelectedReset});
