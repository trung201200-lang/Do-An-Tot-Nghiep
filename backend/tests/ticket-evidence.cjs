// MOCK ADAPTER ONLY. No MySQL connection, MAIN HTTP, RAG, migration or fixtures on disk.
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const lab=require('../tools/ticket-evidence-lab.cjs');
const clone=structuredClone;
const grants=()=>[{grant:'GRANT USAGE ON *.* TO `synthetic_test`@`localhost`'},...lab.TABLES.map(table=>({grant:'GRANT '+(['users','tickets','knowledge_articles','ticket_notifications'].includes(table)?'SELECT, INSERT, UPDATE':'SELECT, INSERT')+' ON `'+lab.DATABASE+'`.`'+table+'` TO `synthetic_test`@`localhost`'}))];
function fixture(options={}){
 const rows=Object.fromEntries(lab.TABLES.map(t=>[t,[]]));
 const actors=Object.fromEntries(Object.entries(lab.ACCOUNTS).map(([key,[email,role]],i)=>[key,{id:i+1,email,role,status:'ACTIVE',name:'Synthetic '+key}]));
 rows.users=Object.values(actors).map(u=>({...u,password:'SYNTHETIC_PRIVATE_SENTINEL'}));
 rows.knowledge_articles=[{id:1,code:'TEST-KB',status:'PUBLISHED',content:'Synthetic fixture, never changed.'}];
 rows.tickets=[{id:1,title:'Existing fixture',created_by:actors.other.id,status:'NEW',priority:'LOW',assigned_to:null,solution:null}];
 let data={schema:{all:'synthetic eight table schema'},rows},next=20,confirmPending=[],active=0;
 const calls=[],journal=[],saved=[],stats={creates:0,reserves:0,maxConcurrent:0};
 const append=(table,row)=>{const r={id:next++,...row};data.rows[table].push(r);return r;};
 const ticket=()=>data.rows.tickets.find(t=>t.id!==1);
 const hist=(t,actor,old,status)=>append('ticket_history',{ticket_id:t.id,actor_id:actors[actor].id,old_status:old,new_status:status,note:'Synthetic status event',created_at:'fixed'});
 const notices=(t,type,sourceId,recipients)=>recipients.forEach(recipient_id=>append('ticket_notifications',{ticket_id:t.id,recipient_id,type,read_at:null,feedback_id:type==='ASSIGNMENT'?null:sourceId,assignment_id:type==='ASSIGNMENT'?sourceId:null}));
 const reply=(status,body={success:status<400})=>({status,body});
 const resolved=()=>data.rows.ticket_solutions.filter(s=>s.ticket_id===ticket()?.id).at(-1);
 function operate(actor,method,path,body,key){
  const t=ticket(),a=actors[actor];
  if(!a)return reply(401);
  if(path.startsWith('/api/notifications')){
   if(a.role==='EMPLOYEE')return reply(403);
   if(method==='PATCH')return reply(404);
   return reply(200,{notifications:data.rows.ticket_notifications.filter(n=>n.recipient_id===a.id),unreadCount:1,nextCursor:null});
  }
  if(path==='/api/tickets/assignees')return reply(200,{assignees:data.rows.users.filter(u=>u.role==='IT')});
  if(method==='POST'&&path==='/api/tickets'){
   stats.creates++;const n=append('tickets',{code:'TKT-MOCK',title:body.title,description:body.description,created_by:a.id,status:'NEW',priority:'LOW',assigned_to:null,solution:null,updated_at:'fixed'});
   hist(n,actor,null,'NEW');return reply(201,{success:true,ticket:clone(n)});
  }
  if(method==='GET'&&path==='/api/tickets')return reply(200,{tickets:data.rows.tickets.map(r=>({...r,needs_rework:r.id===t.id&&r.status==='IN_PROGRESS'&&data.rows.ticket_feedback.length?1:0})).sort((x,y)=>y.needs_rework-x.needs_rework)});
  if(method==='GET'){
   if(a.role==='EMPLOYEE'&&t.created_by!==a.id)return reply(403);
   const internal=new Set(data.rows.ticket_assignments.map(r=>r.history_id));
   return reply(200,{ticket:{...clone(t),current_resolution:clone(resolved()||null),history:clone(data.rows.ticket_history.filter(h=>h.ticket_id===t.id&&(a.role!=='EMPLOYEE'||!internal.has(h.id)))),...(a.role==='EMPLOYEE'?{}:{solutions:clone(data.rows.ticket_solutions)})}});
  }
  const action=path.split('/').at(-1);
  if(action==='assignment'){
   if(a.role!=='ADMIN')return reply(403);if(!key)return reply(400);
   const previous=data.rows.ticket_assignments.find(r=>r.request_key===key&&r.actor_id===a.id);
   if(previous)return previous.to_assignee_id===body.assigneeId&&previous.from_assignee_id===body.expectedAssigneeId?reply(200,{replayed:true}):reply(409);
   if(t.status==='CLOSED'||t.assigned_to!==body.expectedAssigneeId)return reply(409);
   const h=hist(t,actor,t.status,t.status),assignment=append('ticket_assignments',{ticket_id:t.id,actor_id:a.id,from_assignee_id:t.assigned_to,to_assignee_id:body.assigneeId,history_id:h.id,request_key:key});
   t.assigned_to=body.assigneeId;notices(t,'ASSIGNMENT',assignment.id,[body.assigneeId]);return reply(200,{assignment,replayed:false});
  }
  if(action==='accept'){
   if(a.role!=='IT'||t.assigned_to!==a.id)return reply(403);if(t.status!=='NEW')return reply(409);
   hist(t,actor,t.status,'RECEIVED');t.status='RECEIVED';return reply(200,{ticket:clone(t)});
  }
  if(action==='status'){
   if(a.role==='EMPLOYEE')return reply(403);
   if(body.status==='RESOLVED'&&!body.solution?.trim())return reply(400);
   if(body.status==='CLOSED'||t.status==='RESOLVED')return reply(409);
   if(body.status==='RESOLVED'&&(a.role!=='IT'||t.assigned_to!==a.id))return reply(403);
   if(!({RECEIVED:['IN_PROGRESS'],IN_PROGRESS:['RESOLVED']}[t.status]||[]).includes(body.status))return reply(409);
   hist(t,actor,t.status,body.status);t.status=body.status;
   if(body.status==='RESOLVED'){t.solution=body.solution;append('ticket_solutions',{ticket_id:t.id,version:data.rows.ticket_solutions.length+1,content:body.solution,author_id:a.id,source:'IT_SUBMISSION',authored_at:'fixed'});}
   return reply(200,{ticket:clone(t)});
  }
  if(['confirm','rework'].includes(action)){
   if(a.role!=='EMPLOYEE'||a.id!==t.created_by)return reply(403);
   if(!key||(action==='rework'&&!body.reason?.trim()))return reply(400);
   if(resolved()?.id!==body.solutionId)return reply(409);
   const old=data.rows.ticket_feedback.find(f=>f.actor_id===a.id&&f.request_key===key);
   if(old)return old.reason===(body.reason??null)&&old.type===(action==='confirm'?'CONFIRM':'REWORK')?reply(200,{replayed:true,feedback:clone(old)}):reply(409);
   if(t.status!=='RESOLVED')return reply(409);
   const status=action==='confirm'?'CLOSED':'IN_PROGRESS',h=hist(t,actor,t.status,status);
   const f=append('ticket_feedback',{ticket_id:t.id,solution_id:body.solutionId,actor_id:a.id,history_id:h.id,type:action==='confirm'?'CONFIRM':'REWORK',reason:body.reason??null,request_key:key});
   t.status=status;
   if(action==='rework')notices(t,'EMPLOYEE_REWORK',f.id,[t.assigned_to,...data.rows.users.filter(u=>u.role==='ADMIN'&&u.status==='ACTIVE').map(u=>u.id)]);
   return reply(200,{replayed:false,feedback:clone(f)});
  }
  throw Error('UNIMPLEMENTED_MOCK_ENDPOINT');
 }
 const io={
  async identity(){lab.identity({db:lab.DATABASE,account:'synthetic_test@localhost'},'synthetic_test');},
  async snapshot(){return clone(data);},
  async login(){return clone(actors);},
  async confirm(label){return options.cancel!==label;},
  async reserve(out){stats.reserves++;if(options.reservationFailure)throw Error('MOCK_EXISTING_RESERVATION');},
  journal(e){journal.push(lab.sanitize(clone(e)));},save(out){saved.push(lab.sanitize(clone(out)));},
  async call(actor,method,path,body,key){
   calls.push({actor,method,path,body,key});
   if(options.beforeCall)await options.beforeCall({data,actor,method,path,body,key,stats});
   // A rendezvous forces overlapping in-flight confirm requests. A sequential
   // implementation would not pass this test (timeout) or maxConcurrent assertion.
   if(method==='POST'&&path.endsWith('/confirm')&&actor==='employee'&&ticket()?.status==='RESOLVED'&&resolved()?.version===2){
    active++;stats.maxConcurrent=Math.max(stats.maxConcurrent,active);
    await new Promise(resolve=>{confirmPending.push(resolve);if(confirmPending.length===2){const pending=confirmPending;confirmPending=[];pending.forEach(r=>r());}});active--;
   }
   let r=operate(actor,method,path,body,key);
   if(options.afterCall)r=await options.afterCall({data,actor,method,path,body,key,stats,r})||r;
   return clone(r);
  }
 };
 return {io,stats,calls,journal,saved,actors,get data(){return data;}};
}
async function run(options={}){const f=fixture(options),out=lab.newReport('MOCK_WORKFLOW_NOT_LIVE');await lab.execute(f.io,out);return {...f,out};}
test('Exact database and loopback only; reject root and MAIN runtime before connection',()=>{
 for(const db of ['it_support_rag','it_support_rag_ticket_test_123_abcdef','test'])assert.throws(()=>lab.guard(db,'test_user'));
 for(const user of ['root','ROOT','helpdesk_runtime','HELPDESK_RUNTIME','',undefined])assert.throws(()=>lab.guard(lab.DATABASE,user));
 assert.throws(()=>lab.guard(lab.DATABASE,'test_user','remote.invalid'));assert.doesNotThrow(()=>lab.guard(lab.DATABASE,'test_user'));
 assert.throws(()=>lab.identity({db:lab.DATABASE,account:'root@localhost'},'test_user'));
});
test('Cancellation before approval: no write, reservation or POST create',async()=>{
 const r=await run({cancel:'CREATE ONE TEST TICKET'});assert.equal(r.out.status,'STOPPED');assert.equal(r.stats.creates,0);assert.equal(r.stats.reserves,0);assert.equal(r.calls.length,0);
});
test('Sanitization removes credentials, arbitrary bcrypt, JWT, headers and cookie',()=>{
 const secret=crypto.randomBytes(20).toString('hex'),bcrypt='$2b$12$'+'A'.repeat(53),jwt='eyJabc.def.ghi';
 const s=JSON.stringify(lab.sanitize({password:secret,Authorization:'Bearer opaque',Cookie:'session=value',token:jwt,raw:secret+' '+bcrypt+' '+jwt+' Authorization: Bearer other'},[secret]));
 for(const value of [secret,bcrypt,jwt,'session=value','Bearer opaque','Bearer other'])assert.ok(!s.includes(value));
});
test('Full mock workflow preserves fixtures, two solutions, handoff, privacy and concurrent closure',{timeout:12000},async()=>{
 const r=await run();assert.equal(r.out.status,'COMPLETE_EXECUTION_NOT_GRADED');assert.equal(r.out.scope,'MOCK_WORKFLOW_NOT_LIVE');
 assert.equal(r.stats.creates,1);assert.equal(r.stats.reserves,1);assert.equal(r.stats.maxConcurrent,2);assert.equal(r.out.existingRowsPreserved,true);
 assert.equal(r.out.assertions.every(a=>a.pass),true);assert.equal(r.out.after.ticketState.ticket.status,'CLOSED');assert.equal(r.out.after.ticketState.ticket_history.length,9);
 assert.equal(r.out.after.ticketState.ticket_solutions.length,2);assert.equal(r.out.after.ticketState.ticket_feedback.length,2);
 assert.equal(r.out.rag,'NOT_RUN_EXISTING_EVIDENCE_NOT_A_NEW_REQUEST');assert.equal(r.out.adminRework,'NOT_TESTED');
 assert.equal(JSON.stringify(r.saved).includes('SYNTHETIC_PRIVATE_SENTINEL'),false);
 const group=r.journal.filter(e=>e.kind==='CONCURRENCY_HTTP');assert.deepEqual(group.map(e=>e.status).sort(),[200,409]);
});
test('Unexpected HTTP status stops immediately, journals actual response, never retries create',async()=>{
 const r=await run({afterCall:({method,path,r})=>method==='POST'&&path==='/api/tickets'?{...r,status:202}:r});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.safeCode,'ASSERTION_FAILED');assert.equal(r.stats.creates,1);assert.ok(r.out.ticketId);
 assert.equal(r.calls.length,1);assert.ok(r.journal.some(e=>e.kind==='HTTP'&&e.status===202));assert.equal(r.saved.at(-1).status,'PARTIAL');
});
test('Failure after create retains Ticket ID and journal, never creates again',async()=>{
 const r=await run({beforeCall:({stats})=>{if(stats.creates===1)throw Error('MOCK_NETWORK_FAILURE');}});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.stats.creates,1);assert.ok(r.out.ticketId);assert.ok(r.journal.some(e=>e.kind==='TICKET_IDENTIFIED'));assert.ok(r.journal.some(e=>e.kind==='REQUEST_INDETERMINATE'));
});
test('Create timeout remains indeterminate and is never retried',async()=>{
 const r=await run({beforeCall:({method,path})=>{if(method==='POST'&&path==='/api/tickets')throw Error('MOCK_TIMEOUT');}});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.createAttempted,true);assert.equal(r.out.ticketId,null);assert.equal(r.calls.length,1);
});
test('Changed pre-existing fixture is detected and stops workflow',async()=>{
 const r=await run({afterCall:({data,path,method,r})=>{if(path==='/api/tickets'&&method==='POST')data.rows.knowledge_articles[0].content='unexpected change';return r;}});
 assert.equal(r.out.status,'PARTIAL');assert.match(r.out.safeCode,/EXISTING_KNOWLEDGE_ARTICLES_CHANGED/);assert.equal(r.stats.creates,1);assert.equal(r.out.preservationVerification,'NOT_VERIFIED');
});
test('Failed request that unexpectedly changes data is detected',async()=>{
 const r=await run({afterCall:({data,actor,method,r})=>{if(actor==='other'&&method==='GET')data.rows.tickets.at(-1).priority='HIGH';return r;}});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.safeCode,'REJECTED_OR_REPLAY_CHANGED_DATA');
});
test('Duplicate assignment rows on same-key retry are detected',async()=>{
 const r=await run({afterCall:({data,path,r})=>{if(path.endsWith('/assignment')&&r.body.replayed){const n=clone(data.rows.ticket_assignments[0]);n.id=999;data.rows.ticket_assignments.push(n);}return r;}});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.safeCode,'DUPLICATE_REQUEST');
});
test('Duplicate feedback from concurrent request is detected',{timeout:12000},async()=>{
 const r=await run({afterCall:({data,actor,path,r})=>{if(actor==='employee'&&path.endsWith('/confirm')&&data.rows.ticket_solutions.length===2&&r.status===409){data.rows.ticket_feedback.push({...data.rows.ticket_feedback.at(-1),id:999});}return r;}});
 assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.safeCode,'DUPLICATE_SOLUTION');
});
test('Mid-workflow student stop produces partial report and preserves existing rows',async()=>{
 const r=await run({cancel:'REVIEW SOLUTION V1'});assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.after.ticketState.ticket.status,'RESOLVED');assert.equal(r.out.after.ticketState.ticket_solutions.length,1);assert.equal(r.stats.creates,1);
});
test('Existing reservation prevents create before network dispatch',async()=>{
 const r=await run({reservationFailure:true});assert.equal(r.stats.creates,0);assert.equal(r.calls.length,0);assert.equal(r.out.status,'STOPPED');
});
test('Snapshot detects extra users, deletion and structural schema change',()=>{
 for(const mutate of [s=>s.rows.users.pop(),s=>s.rows.users.push({id:100}),s=>{s.schema.all='changed';}]){
  const f=fixture(),a=clone(f.data),b=clone(a);mutate(b);assert.throws(()=>lab.preserved(a,b,null));
 }
});
test('Read-only recovery locates committed create after response loss; does not resend POST',async()=>{
 const r=await run({afterCall:({method,path})=>{if(method==='POST'&&path==='/api/tickets')throw Error('MOCK_RESPONSE_LOST');}});
 assert.equal(r.stats.creates,1);assert.equal(r.calls.length,1);assert.ok(r.out.ticketId);assert.equal(r.out.status,'PARTIAL');assert.equal(r.out.existingRowsPreserved,true);
 assert.ok(r.journal.some(e=>e.kind==='TICKET_IDENTIFIED_READ_ONLY_AFTER_ERROR'));
});
test('Live adapter wiring: real loopback HTTP/auth/controllers, mocked MySQL and Ticket persistence only',{timeout:20000},async()=>{
 const fs=require('node:fs'),Module=require('node:module'),bcrypt=require('bcrypt');
 const x=require('../tools/rag-evidence.cjs'),deployment=require('../tools/ticket-deployment.cjs'),f=fixture();
 const websiteSecret=crypto.randomBytes(24).toString('hex'),dbSecret=crypto.randomBytes(24).toString('hex');
 for(const u of f.data.rows.users)u.password=await bcrypt.hash(websiteSecret,4);
 const writes=[],lines=[],prompts=[],options=[],cacheBefore=new Map(Object.entries(require.cache));let ended=false,meSelects=0;
 const original={read:fs.readFileSync,write:fs.writeFileSync,append:fs.appendFileSync,exists:fs.existsSync,load:Module._load,log:console.log,prompt:x.prompt,save:x.save,inspect:deployment.inspect};
 const pool={
  async query(sql){
   if(sql.startsWith('SELECT DATABASE'))return [[{db:lab.DATABASE,account:'synthetic_test@localhost'}]];
   if(sql==='SHOW GRANTS FOR CURRENT_USER')return [grants()];
   if(/^(SET TRANSACTION|START TRANSACTION)/.test(sql))return [];
   const show=/^SHOW CREATE TABLE `(\w+)`$/.exec(sql);if(show)return [[{'Create Table':'CREATE TABLE '+show[1]+' (id INT)'}]];
   const select=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);assert.ok(select,'Only known read-only TEST snapshot SQL');return [clone(f.data.rows[select[1]])];
  },
  async execute(sql,args){
   if(sql.includes('FROM users WHERE email'))return [f.data.rows.users.filter(u=>u.email===args[0]).map(u=>clone(u))];
   if(sql.includes('FROM users WHERE id')){meSelects++;return [f.data.rows.users.filter(u=>u.id===args[0]).map(({password,...rest})=>clone(rest))];}
   assert.fail('Unexpected SQL in mocked MySQL adapter');
  },async getConnection(){return {...this,release(){}};},async commit(){},async rollback(){},async end(){ended=true;}
 };
 const actor=user=>Object.keys(f.actors).find(k=>f.actors[k].id===user.id);
 async function model(user,method,path,body,key){const r=await f.io.call(actor(user),method,path,body,key);if(r.status>=400)throw Object.assign(Error('Synthetic business rejection'),{status:r.status,isTicketError:true});return r.body;}
 const tickets={
  async create(u,title,description){return (await model(u,'POST','/api/tickets',{title,description})).ticket;},
  async list(u){return (await model(u,'GET','/api/tickets')).tickets;},
  async detail(u,id){return (await model(u,'GET','/api/tickets/'+id)).ticket;},
  async assignees(){return f.data.rows.users.filter(u=>u.role==='IT').map(({password,...u})=>u);},
  async change(u,id,action,value){return (await model(u,'PATCH','/api/tickets/'+id+'/'+action,value||{})).ticket;},
  async assign(u,id,{requestKey,...body}){return model(u,'PATCH','/api/tickets/'+id+'/assignment',body,requestKey);},
  async respond(u,id,{type,solutionId,reason,requestKey}){return model(u,'POST','/api/tickets/'+id+'/'+(type==='CONFIRM'?'confirm':'rework'),{solutionId,...(reason===null?{}:{reason})},requestKey);}
 };
 const notifications={async list(u){return model(u,'GET','/api/notifications?limit=100');},async read(u,id){return model(u,'PATCH','/api/notifications/'+id+'/read',{});}};
 try{
  fs.readFileSync=function(file,...args){assert.ok(!/[\\/]\.env$/i.test(String(file)),'No .env read');return original.read.call(this,file,...args);};
  fs.writeFileSync=(file,data)=>{assert.match(String(file),/[\\/]backend[\\/]\.cache[\\/]rag-evidence[\\/]/);writes.push({file:String(file),data:String(data)});};
  fs.appendFileSync=(file,data)=>{assert.match(String(file),/\.progress\.jsonl$/);lines.push(String(data));};
  fs.existsSync=function(file){if(String(file).endsWith('ticket-evidence-active.json'))return false;return original.exists.call(this,file);};
  x.save=out=>'backend/.cache/rag-evidence/'+out.runId+'.json';
  x.prompt=async(label,hidden)=>{prompts.push({label,hidden});if(label.startsWith('MySQL TEST user'))return 'synthetic_test';if(label.startsWith('MySQL TEST password')){assert.equal(hidden,true);return dbSecret;}if(label.startsWith('Website ')){assert.equal(hidden,true);return websiteSecret;}return label.match(/^Type (.+) to continue/)[1];};
  deployment.inspect=async c=>{assert.equal(c,pool);return {complete:true};};
  Module._load=function(id,...args){
   if(id==='mysql2/promise')return {createPool:opts=>{options.push(opts);return pool;}};
   if(id==='../models/ticketModel')return tickets;
   if(id==='../models/notificationModel')return notifications;
   return original.load.call(this,id,...args);
  };
  console.log=line=>lines.push(String(line));
  await lab.run();
  const reports=writes.filter(w=>w.file.endsWith('.json')&&!w.file.endsWith('ticket-evidence-active.json')).map(w=>JSON.parse(w.data));
  const out=reports.at(-1);assert.equal(out.status,'COMPLETE_EXECUTION_NOT_GRADED',out.safeCode||out.checkpoint);
  assert.equal(options.length,1);assert.equal(options[0].database,lab.DATABASE);assert.equal(options[0].host,'127.0.0.1');assert.equal(options[0].user,'synthetic_test');assert.equal(options[0].password,dbSecret);
  assert.equal(f.stats.creates,1);assert.equal(f.stats.maxConcurrent,2);assert.equal(ended,true);assert.ok(meSelects>5);
  assert.equal(out.events.filter(e=>e.kind==='HTTP_LOGIN'&&e.status===200).length,5);assert.equal(out.events.filter(e=>e.kind==='HTTP_ME'&&e.status===200).length,5);
  const printed=JSON.stringify({writes,lines});for(const v of [websiteSecret,dbSecret,...f.data.rows.users.map(u=>u.password)])assert.ok(!printed.includes(v));
  assert.equal(writes.some(w=>w.file.endsWith('ticket-evidence-active.json')),true);
  assert.equal(prompts.filter(p=>p.label.startsWith('Website ')&&p.hidden).length,5);
 }finally{
  Object.assign(fs,{readFileSync:original.read,writeFileSync:original.write,appendFileSync:original.append,existsSync:original.exists});Module._load=original.load;console.log=original.log;x.prompt=original.prompt;x.save=original.save;deployment.inspect=original.inspect;
  for(const key of Object.keys(require.cache))if(!cacheBefore.has(key))delete require.cache[key];for(const [key,value]of cacheBefore)require.cache[key]=value;
 }
});
test('Exact 20 TEST table privileges; reject missing, excess, global, MAIN and grant option',()=>{
 assert.doesNotThrow(()=>lab.verifyGrants(grants()));
 for(const values of [grants().slice(0,-1),[...grants(),{grant:'GRANT DELETE ON `'+lab.DATABASE+'`.`tickets` TO `synthetic_test`@`localhost`'}],
  [...grants(),{grant:'GRANT SELECT ON *.* TO `synthetic_test`@`localhost`'}],
  [...grants(),{grant:'GRANT SELECT ON `it_support_rag`.`tickets` TO `synthetic_test`@`localhost`'}],
  grants().map((r,i)=>({grant:r.grant+(i===1?' WITH GRANT OPTION':'')}))])assert.throws(()=>lab.verifyGrants(values));
});
test('Diagnosis checks all five after mismatch, missing, inactive and HTTP failure',async()=>{
 let comparisons=0,httpCalls=0;const events=[];
 const rows=Object.entries(lab.ACCOUNTS).map(([actor,[email,role]],i)=>({id:i+1,email,role,status:actor==='itA'?'INACTIVE':'ACTIVE',password:'$2b$12$'+'A'.repeat(53)}));
 const results=await lab.diagnoseAccounts({find:async email=>rows.filter(r=>r.email===email&&email!==lab.ACCOUNTS.other[0]),candidate:async()=>({first:'synthetic-input',repeat:'synthetic-input'}),
  compare:async()=>++comparisons!==1,http:async email=>{httpCalls++;const row=rows.find(r=>r.email===email);if(email===lab.ACCOUNTS.itB[0])throw Error('Synthetic HTTP unavailable');const success=email===lab.ACCOUNTS.admin[0];return {loginStatus:success?200:401,meStatus:success?200:null,loginUser:success?row:null,meUser:success?row:null};}
 },r=>events.push(r));
 assert.deepEqual(results.map(r=>r.diagnosis),['PASSWORD_MISMATCH','ACCOUNT_NOT_FOUND','ACCOUNT_INACTIVE','HTTP_AUTH_FAILURE','LOGIN_VERIFIED']);assert.equal(httpCalls,5);assert.equal(events.length,5);
});
test('Diagnosis rejects invalid bcrypt, wrong role/ID and entry mismatch without reset',async()=>{
 const rows=Object.entries(lab.ACCOUNTS).map(([actor,[email,role]],i)=>({id:actor==='admin'?99:i+1,email,role:actor==='itB'?'ADMIN':role,status:'ACTIVE',password:actor==='employee'?'INVALID_SYNTHETIC':'$2b$12$'+'A'.repeat(53)}));
 const results=await lab.diagnoseAccounts({find:async email=>rows.filter(r=>r.email===email),candidate:async email=>({first:'synthetic',repeat:email===lab.ACCOUNTS.other[0]?'different':'synthetic'}),compare:async()=>true,
  http:async email=>{const r=rows.find(r=>r.email===email);return {loginStatus:email===lab.ACCOUNTS.employee[0]?401:200,meStatus:200,loginUser:r,meUser:r};}});
 assert.equal(results[0].diagnosis,'STORED_BCRYPT_FORMAT_INVALID');assert.equal(results[1].diagnosis,'HIDDEN_ENTRIES_DIFFER');assert.equal(results[3].diagnosis,'ACCOUNT_ROLE_MISMATCH');assert.equal(results[4].diagnosis,'ACCOUNT_ID_MISMATCH');
});
test('SQL guard permits only reviewed auth SELECTs, blocks writes even if called accidentally',async()=>{
 const statements=[],c={execute:async sql=>{statements.push(sql);return [[]];}},pool=lab.diagnosticReadOnly(c);
 await pool.execute('SELECT id,email,role,status,password FROM users WHERE email = ?',['synthetic']);
 for(const sql of ['UPDATE users SET password=?','DELETE FROM tickets','SELECT * FROM it_support_rag.users','INSERT INTO tickets VALUES (?)'])assert.throws(()=>pool.execute(sql,[]),{safeCode:'DIAGNOSIS_SELECT_ONLY'});
 assert.equal(statements.length,1);
});
test('Five-account diagnosis adapter uses real HTTP/bcrypt/JWT, READ ONLY mock SQL; preserves old evidence',{timeout:15000},async()=>{
 const fs=require('node:fs'),Module=require('node:module'),bcrypt=require('bcrypt'),x=require('../tools/rag-evidence.cjs'),deployment=require('../tools/ticket-deployment.cjs');
 const id='11111111-1111-4111-8111-111111111111',password=crypto.randomBytes(24).toString('hex'),dbSecret=crypto.randomBytes(24).toString('hex');
 const f=fixture();for(const u of f.data.rows.users)u.password=await bcrypt.hash(password,4);
 // First candidate is intentionally wrong; remaining four must still run.
 const wrong=crypto.randomBytes(24).toString('hex');
 const failed={database:lab.DATABASE,scope:'REAL_HTTP_AUTH_MYSQL_TEST_TICKET',status:'STOPPED',safeCode:'REAL_LOGIN_FAILED',createAttempted:false,writeAttempted:false,ticketId:null,before:{counts:Object.fromEntries(lab.TABLES.map(t=>[t,f.data.rows[t].length]))}};
 const failedBytes=Buffer.from(JSON.stringify(failed)),writes=[],logs=[],sqls=[],prompts=[],connectionOptions=[],cacheBefore=new Map(Object.entries(require.cache));let ended=false;
 const original={read:fs.readFileSync,write:fs.writeFileSync,exists:fs.existsSync,load:Module._load,prompt:x.prompt,save:x.save,inspect:deployment.inspect,log:console.log};
 const c={async query(sql){sqls.push(sql);assert.match(sql,/^(SELECT|SHOW|SET SESSION|START TRANSACTION)/);
  if(sql.startsWith('SELECT DATABASE'))return [[{db:lab.DATABASE,account:'synthetic_test@localhost'}]];
  if(sql.startsWith('SHOW GRANTS'))return [grants()];if(sql.startsWith('SET ')||sql.startsWith('START '))return [];
  const m=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);if(m)return [clone(f.data.rows[m[1]])];
  const s=/^SHOW CREATE TABLE `(\w+)`$/.exec(sql);assert.ok(s);return [[{'Create Table':'CREATE TABLE '+s[1]}]];
 },async execute(sql,args){sqls.push(sql);assert.match(sql,/^SELECT /);if(sql.includes('WHERE email'))return [clone(f.data.rows.users.filter(u=>u.email===args[0]))];if(sql.includes('WHERE id'))return [f.data.rows.users.filter(u=>u.id===args[0]).map(({password,...u})=>u)];assert.fail('Unexpected query');},async commit(){},async rollback(){},async end(){ended=true;}};
 try{
  fs.readFileSync=function(file,...args){const name=String(file);assert.ok(!/[\\/]\.env$/i.test(name));if(name.endsWith(id+'.json'))return failedBytes;return original.read.call(this,file,...args);};
  fs.existsSync=function(file){if(String(file).endsWith('ticket-evidence-active.json'))return false;return original.exists.call(this,file);};
  fs.writeFileSync=(file,data)=>{assert.ok(!String(file).endsWith(id+'.json'));assert.ok(!String(file).endsWith('ticket-evidence-active.json'));assert.match(String(file),/[\\/]backend[\\/]\.cache[\\/]rag-evidence[\\/]/);writes.push(JSON.parse(data));};
  x.save=out=>'backend/.cache/rag-evidence/'+out.runId+'.json';
  x.prompt=async(label,hidden)=>{prompts.push({label,hidden});if(label.startsWith('MySQL TEST user'))return 'synthetic_test';assert.equal(hidden,true);if(label.startsWith('MySQL TEST password'))return dbSecret;
   if(label.startsWith('Website '))return label.includes(lab.ACCOUNTS.employee[0])?wrong:password;const previous=prompts.at(-2);return previous.label.includes(lab.ACCOUNTS.employee[0])?wrong:password;};
  Module._load=function(name,...args){if(name==='mysql2/promise')return {createConnection:async opts=>{connectionOptions.push(opts);return c;}};return original.load.call(this,name,...args);};
  deployment.inspect=async()=>({complete:true});console.log=line=>logs.push(String(line));
  await lab.runDiagnosis(id);const out=writes.at(-1);assert.equal(out.status,'DIAGNOSIS_COMPLETE');assert.equal(out.accounts.length,5);
  assert.equal(out.accounts[0].diagnosis,'PASSWORD_MISMATCH');assert.ok(out.accounts.slice(1).every(a=>a.diagnosis==='LOGIN_VERIFIED'));assert.equal(out.allLoginsVerified,false);
  assert.equal(out.dataUnchanged,true);assert.equal(out.schemaUnchanged,true);assert.equal(out.reservationUnchanged,true);assert.equal(out.reservationBefore.exists,false);assert.equal(ended,true);
  assert.equal(connectionOptions.length,1);assert.equal(connectionOptions[0].database,lab.DATABASE);assert.equal(connectionOptions[0].user,'synthetic_test');
  assert.ok(sqls.includes('SET SESSION TRANSACTION READ ONLY'));assert.equal(sqls.filter(s=>s==='START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY').length,2);
  assert.equal(prompts.filter(p=>p.label.startsWith('Website ')).length,5);assert.equal(prompts.filter(p=>p.label.startsWith('Repeat ')).length,5);
  const printed=JSON.stringify({writes,logs});for(const s of [password,dbSecret,wrong,...f.data.rows.users.map(u=>u.password)])assert.ok(!printed.includes(s));
 }finally{
  Object.assign(fs,{readFileSync:original.read,writeFileSync:original.write,existsSync:original.exists});Module._load=original.load;x.prompt=original.prompt;x.save=original.save;deployment.inspect=original.inspect;console.log=original.log;
  for(const key of Object.keys(require.cache))if(!cacheBefore.has(key))delete require.cache[key];for(const [key,value]of cacheBefore)require.cache[key]=value;
 }
});
