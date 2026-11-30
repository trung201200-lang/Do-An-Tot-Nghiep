const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {migrateOperations}=require('../tools/migrate-ticket-operations.cjs');
const {connect}=require('../tools/ticket-stage1-database.cjs');
exports.runChecks=async({check,pool,actors,request,status,send,fixture,detail,state,base})=>{
  await check('007 refuses the primary database before any DDL or DML',async()=>{
    const c=await connect();try{await assert.rejects(migrateOperations(c),{code:'TEST_DATABASE_GUARD'});}finally{await c.end();}
  });
  for(const [key,role,active] of [['newIt','IT','ACTIVE'],['admin2','ADMIN','ACTIVE'],['inactiveAdmin','ADMIN','INACTIVE'],['inactiveIt','IT','INACTIVE']]){
    const[r]=await pool.execute('INSERT INTO users (name,email,password,role,status) VALUES (?,?,?,?,?)',['Stage 3 '+key,key.toLowerCase()+'@stage3.invalid','NOT_A_LOGIN_HASH_TEST_ONLY',role,active]);
    actors[key]={id:r.insertId,role,status:active};
  }
  const notifications=async id=>(await pool.execute('SELECT * FROM ticket_notifications WHERE ticket_id=? ORDER BY id',[id]))[0];
  const assign=(t,to,expected=t.assigned_to,actor='admin',expectedStatus=200,key=randomUUID())=>request(actor,'PATCH','/'+t.id+'/assignment',{assigneeId:to,expectedAssigneeId:expected},expectedStatus,key);
  async function noticeRequest(actor,method,suffix='',expected=200){
    const r=await fetch(base.replace('/tickets','/notifications')+suffix,{method,headers:{'Content-Type':'application/json',...(actor?{'X-Test-Actor':actor}:{})},...(method==='PATCH'?{body:'{}'}:{})});
    assert.equal(r.status,expected);return r.json();
  }
  let returned, assigned;
  await check('Employee rework notifies assigned IT and all ACTIVE admins exactly once',async()=>{
    returned=await fixture();const key=randomUUID();
    await send(returned.id,'rework',returned.current_resolution.id,'Employee public reason.','owner',200,key);
    const rows=await notifications(returned.id),[admins]=await pool.query("SELECT id FROM users WHERE role='ADMIN' AND status='ACTIVE'");
    assert.deepEqual(rows.map(x=>x.recipient_id).sort((a,b)=>a-b),[actors.it.id,...admins.map(a=>a.id)].sort((a,b)=>a-b));
    assert.ok(rows.every(x=>x.type==='EMPLOYEE_REWORK'&&x.read_at===null));
    await send(returned.id,'rework',returned.current_resolution.id,'Employee public reason.','owner',200,key);
    assert.deepEqual(await notifications(returned.id),rows);
  });
  await check('Only recipient lists/reads notifications; paging and read retry are safe',async()=>{
    const rows=await notifications(returned.id),mine=rows.find(r=>r.recipient_id===actors.it.id);
    const list=await noticeRequest('it','GET','?limit=1');assert.equal(list.notifications.length,1);assert.ok(list.unreadCount>0);
    const [owned]=await pool.execute('SELECT id FROM ticket_notifications WHERE recipient_id=?',[actors.it.id]);
    const ownIds=new Set(owned.map(n=>n.id));assert.ok(list.notifications.every(n=>ownIds.has(n.id)));
    if(list.nextCursor){const page=await noticeRequest('it','GET','?limit=1&before='+list.nextCursor);assert.ok(page.notifications.every(n=>ownIds.has(n.id)&&n.id<list.nextCursor));}
    const other=await noticeRequest('newIt','GET');assert.equal(other.notifications.length,0);
    await noticeRequest('owner','GET','',403);await noticeRequest(null,'GET','',401);
    await noticeRequest('newIt','PATCH','/'+mine.id+'/read',404);
    const a=await noticeRequest('it','PATCH','/'+mine.id+'/read'),b=await noticeRequest('it','PATCH','/'+mine.id+'/read');
    assert.ok(a.notification.read_at);assert.equal(a.notification.read_at,b.notification.read_at);
    await noticeRequest('it','GET','?limit=101',400);
  });
  await check('ADMIN assigns NEW without changing state, solution or priority; retry notifies once',async()=>{
    assigned=await fixture('NEW');const before=await state(assigned.id),key=randomUUID();
    await assign(assigned,actors.newIt.id,null,'admin',200,key);
    const after=await state(assigned.id);
    for(const k of ['status','solution','priority'])assert.equal(after.ticket[k],before.ticket[k]);
    assert.equal(after.ticket.assigned_to,actors.newIt.id);assert.equal(after.history.length,before.history.length+1);
    const notes=await notifications(assigned.id);assert.equal(notes.length,1);assert.equal(notes[0].recipient_id,actors.newIt.id);
    await assign(assigned,actors.newIt.id,null,'admin',200,key);assert.deepEqual(await notifications(assigned.id),notes);
    const adminView=(await request('admin','GET','/'+assigned.id)).ticket;assert.ok(adminView.history.at(-1).assignment_id);
  });
  await check('Only ACTIVE IT is assignable; stale/foreign roles/closed assignment rejected',async()=>{
    const options=await request('admin','GET','/assignees');assert.ok(options.assignees.some(x=>x.id===actors.newIt.id));
    assert.equal(options.assignees.some(x=>x.id===actors.inactiveIt.id),false);
    await request('it','GET','/assignees',undefined,403);
    await request('owner','GET','/assignees',undefined,403);
    for(const target of [actors.owner.id,actors.admin.id,actors.inactiveIt.id,2147483647])await assign(assigned,target,actors.newIt.id,'admin',400);
    for(const actor of ['it','owner'])await assign(assigned,actors.it.id,actors.newIt.id,actor,403);
    await assign(assigned,actors.it.id,null,'admin',409);
    const t=await fixture();await send(t.id,'confirm',t.current_resolution.id);await assign(t,actors.newIt.id,t.assigned_to,'admin',409);
  });
  await check('Assigned NEW can only be accepted by its IT; ADMIN cannot self-accept',async()=>{
    await request('it','PATCH','/'+assigned.id+'/accept',{},403);
    await request('admin','PATCH','/'+assigned.id+'/accept',{},403);
    await request('newIt','PATCH','/'+assigned.id+'/accept',{});
    assert.equal((await state(assigned.id)).ticket.assigned_to,actors.newIt.id);
  });
  await check('Concurrent assignment and acceptance cannot overwrite each other',async()=>{
    const t=await fixture('NEW');
    const options=[['admin','assignment',{assigneeId:actors.newIt.id,expectedAssigneeId:null}],['it','accept',{}]];
    const replies=await Promise.all(options.map(([actor,action,body])=>fetch(base+'/'+t.id+'/'+action,{method:'PATCH',headers:{'Content-Type':'application/json','X-Test-Actor':actor,'Idempotency-Key':randomUUID()},body:JSON.stringify(body)})));
    const codes=replies.map(r=>r.status);await Promise.all(replies.map(r=>r.arrayBuffer()));
    assert.equal(codes.filter(n=>n===200).length,1);
    const saved=await state(t.id);
    if(codes[0]===200){assert.equal(codes[1],403);assert.equal(saved.ticket.status,'NEW');assert.equal(saved.ticket.assigned_to,actors.newIt.id);}
    else{assert.equal(codes[0],409);assert.equal(saved.ticket.status,'RECEIVED');assert.equal(saved.ticket.assigned_to,actors.it.id);}
  });
  await check('Transfer immediately revokes old IT solution rights, preserves data, notifies new IT',async()=>{
    const t=await fixture('IN_PROGRESS'),before=await state(t.id);
    await assign(t,actors.newIt.id);
    await status(t.id,{status:'RESOLVED',solution:'Old IT denied.'},'it',403);
    await status(t.id,{status:'RESOLVED',solution:'New assignee solution.'},'newIt');
    const saved=await state(t.id);assert.equal(saved.solutions[0].author_id,actors.newIt.id);assert.equal(saved.ticket.priority,before.ticket.priority);
    assert.equal((await notifications(t.id)).at(-1).recipient_id,actors.newIt.id);
  });
  await check('ADMIN rework preserves solutions/assignment/priority; only assignee is notified',async()=>{
    const t=await fixture(),before=await state(t.id),key=randomUUID();
    await send(t.id,'admin-rework',t.current_resolution.id,'INTERNAL_ADMIN_SENTINEL','admin',200,key);
    const after=await state(t.id);assert.equal(after.ticket.status,'IN_PROGRESS');
    for(const k of ['solution','assigned_to','priority'])assert.equal(after.ticket[k],before.ticket[k]);
    assert.deepEqual(after.solutions,before.solutions);
    const notes=await notifications(t.id);assert.equal(notes.length,1);assert.equal(notes[0].recipient_id,actors.it.id);assert.equal(notes[0].type,'ADMIN_REWORK');
    await send(t.id,'admin-rework',t.current_resolution.id,'INTERNAL_ADMIN_SENTINEL','admin',200,key);assert.deepEqual(await notifications(t.id),notes);
    const owner=await detail(t.id),admin=(await request('admin','GET','/'+t.id)).ticket,it=(await request('it','GET','/'+t.id)).ticket;
    assert.equal(owner.status,'IN_PROGRESS');assert.equal(owner.needs_rework,false);
    for(const text of ['INTERNAL_ADMIN_SENTINEL','ADMIN_REWORK'])assert.equal(JSON.stringify(owner).includes(text),false);
    assert.equal(Object.hasOwn(owner,'solutions'),false);assert.equal(owner.history.length,before.history.length);
    const publicRow=(await request('owner','GET','')).tickets.find(row=>row.id===t.id);
    assert.equal(Number(publicRow.needs_rework),0);assert.equal(publicRow.rework_requested_at,null);
    assert.equal(JSON.stringify(publicRow).includes('INTERNAL_ADMIN_SENTINEL'),false);
    assert.equal(admin.needs_rework,true);assert.ok(JSON.stringify(admin.solutions).includes('INTERNAL_ADMIN_SENTINEL'));assert.ok(JSON.stringify(it.solutions).includes('INTERNAL_ADMIN_SENTINEL'));
  });
  await check('ADMIN rework requires reason/version and cannot write solution or close',async()=>{
    const t=await fixture();await send(t.id,'admin-rework',t.current_resolution.id,'','admin',400);
    await send(t.id,'admin-rework',t.current_resolution.id,'Denied','it',403);
    await send(t.id,'admin-rework',t.current_resolution.id,'Denied','owner',403);
    await status(t.id,{status:'CLOSED'},'admin',409);await status(t.id,{status:'IN_PROGRESS'},'admin',409);
    await send(t.id,'admin-rework',t.current_resolution.id,'Try again.','admin');
    await status(t.id,{status:'RESOLVED',solution:'Admin overwrite.'},'admin',403);
  });
  await check('Owner confirm races ADMIN rework: exactly one event wins',async()=>{
    const t=await fixture();const specs=[['owner','confirm',{}],['admin','admin-rework',{reason:'Review failed.'}]];
    const replies=await Promise.all(specs.map(([actor,action,extra])=>fetch(base+'/'+t.id+'/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Test-Actor':actor,'Idempotency-Key':randomUUID()},body:JSON.stringify({solutionId:t.current_resolution.id,...extra})})));
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);await Promise.all(replies.map(r=>r.arrayBuffer()));
    const saved=await state(t.id);assert.equal(saved.feedback.length,1);assert.equal(saved.history.length,5);
    assert.equal((await notifications(t.id)).length,saved.ticket.status==='CLOSED'?0:1);
  });
  await check('Rework order uses latest feedback time, never priority or CLOSED',async()=>{
    const older=await fixture(),newer=await fixture(),normal=await fixture('IN_PROGRESS');
    await send(older.id,'rework',older.current_resolution.id,'Older return.');
    await send(newer.id,'admin-rework',newer.current_resolution.id,'Newer return.','admin');
    // Explicit clocks only in synthetic test records, not original data.
    await pool.execute('UPDATE ticket_feedback SET created_at=? WHERE ticket_id=?',['2026-01-01 10:00:00',older.id]);
    await pool.execute('UPDATE ticket_feedback SET created_at=? WHERE ticket_id=?',['2026-01-02 10:00:00',newer.id]);
    for(const actor of ['it','admin']){const list=(await request(actor,'GET','')).tickets;const idx=id=>list.findIndex(x=>x.id===id);assert.ok(idx(newer.id)<idx(older.id));assert.ok(idx(older.id)<idx(normal.id));}
    await status(newer.id,{status:'RESOLVED',solution:'Revision ready.'});
    assert.equal((await request('it','GET','/'+newer.id)).ticket.needs_rework,false);
    assert.equal((await state(newer.id)).ticket.priority,newer.priority);
  });
  await check('Notification insertion failure rolls back feedback/history/status and assignment',async()=>{
    const t=await fixture(),u=await fixture('NEW'),before=await state(t.id),beforeAssign=await state(u.id),get=pool.getConnection;
    pool.getConnection=async function(){const c=await get.call(this);return new Proxy(c,{get(target,key){if(key==='execute')return(sql,args)=>sql.startsWith('INSERT INTO ticket_notifications')?Promise.reject(Object.assign(new Error('test'),{code:'TEST_FAILURE'})):target.execute(sql,args);return typeof target[key]==='function'?target[key].bind(target):target[key];}});};
    try{await send(t.id,'rework',t.current_resolution.id,'Rollback.','owner',500);await send(t.id,'admin-rework',t.current_resolution.id,'Rollback.','admin',500);await assign(u,actors.newIt.id,null,'admin',500);}finally{pool.getConnection=get;}
    assert.deepEqual(await state(t.id),before);assert.deepEqual(await state(u.id),beforeAssign);
    assert.equal((await notifications(t.id)).length,0);assert.equal((await pool.execute('SELECT * FROM ticket_assignments WHERE ticket_id=?',[u.id]))[0].length,0);
  });
  await check('Notification access follows current role; reassigned/legacy solution attribution remains honest',async()=>{
    const notes=await notifications(returned.id),id=notes.find(n=>n.recipient_id===actors.it.id).id;
    const previous=actors.it.role;actors.it.role='EMPLOYEE';try{await noticeRequest('it','GET','',403);await noticeRequest('it','PATCH','/'+id+'/read',403);}finally{actors.it.role=previous;}
    const legacy=(await request('admin','GET','/149')).ticket;
    assert.ok(legacy.solutions.every(s=>s.source!=='LEGACY_SNAPSHOT'||(s.author_id===null&&s.authored_at===null)));
  });
  await check('007 rerun preserves every existing solution/feedback/assignment/notification',async()=>{
    const tables=['ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'],before={};
    for(const t of tables)before[t]=(await pool.query('SELECT * FROM '+t+' ORDER BY id'))[0];
    const c=await pool.getConnection();try{await migrateOperations(c);}finally{c.release();}
    for(const t of tables)assert.deepEqual((await pool.query('SELECT * FROM '+t+' ORDER BY id'))[0],before[t]);
  });
};
if(require.main===module){
  // Reuse the guarded stage 2 harness and its fresh test-database restore.
  process.argv.push('--stage3');
  require('./ticket-feedback-stage2.cjs');
}
