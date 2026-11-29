// Real isolated MySQL + real Ticket routes. Auth identities are injected in this process only.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const db = require('../tools/ticket-stage1-database.cjs');
const { migrate } = require('../tools/migrate-ticket-solutions.cjs');
const { migrateFeedback } = require('../tools/migrate-ticket-feedback.cjs');
const { migrateOperations } = require('../tools/migrate-ticket-operations.cjs');
let pool, server, name, backup, step = 'setup', passed = 0;
const checks = [];
async function check(label, work) { step = label; await work(); passed++; checks.push(label); console.log('PASS ' + label); }
async function run() {
  db.ensure([4,5].includes(process.argv.length) && process.argv[2] === '--backup-dir' && (process.argv.length===4||process.argv[4]==='--stage3'), 'USAGE_BACKUP_DIR');
  ({ name, backup } = await db.restoreTest(process.argv[3]));
  console.log(JSON.stringify({ database: name, mode: 'ISOLATED_MYSQL_HTTP_INJECTED_AUTH' }));
  pool = mysql.createPool({ ...db.config(), database: name, connectionLimit: 5 });
  const original = {};
  for (const table of db.TABLES) original[table] = (await pool.query('SELECT * FROM ' + table + ' ORDER BY id'))[0];
  const c = await pool.getConnection();
  try { await migrate(c); await migrateFeedback(c); } finally { c.release(); }
  await check('006 reruns safely; 005 snapshots and old rows are preserved', async () => {
    const [before] = await pool.query('SELECT * FROM ticket_solutions ORDER BY id');
    const connection = await pool.getConnection();
    try { await migrateFeedback(connection); } finally { connection.release(); }
    assert.deepEqual((await pool.query('SELECT * FROM ticket_solutions ORDER BY id'))[0], before);
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM ticket_feedback'))[0][0].n, 0);
  });
  await check('006 refuses the primary database before any write', async () => {
    const connection = await db.connect();
    try { await assert.rejects(migrateFeedback(connection), { code: 'TEST_DATABASE_GUARD' }); } finally { await connection.end(); }
  });
  const migrationConnection=await pool.getConnection();
  try{await migrateOperations(migrationConnection);}finally{migrationConnection.release();}
  const actors = {};
  for (const [key, role] of [['owner','EMPLOYEE'],['other','EMPLOYEE'],['it','IT'],['admin','ADMIN']]) {
    const [r] = await pool.execute('INSERT INTO users (name,email,password,role,status) VALUES (?,?,?,?,?)',
      ['Stage 2 ' + key, key + '@ticket-stage2.invalid', 'NOT_A_LOGIN_HASH_TEST_ONLY', role, 'ACTIVE']);
    actors[key] = { id: r.insertId, role, status: 'ACTIVE' };
  }
  const dbPath = require.resolve('../src/config/db'), authPath = require.resolve('../src/middleware/authMiddleware');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: pool };
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports(req, res, next) {
    const key = req.get('X-Test-Actor');
    if (!Object.hasOwn(actors, key || '')) return res.status(401).json({ success: false });
    req.user = actors[key]; next();
  } };
  const express = require('express'), app = express();
  app.use(express.json()); app.use('/api/tickets', require('../src/routes/ticketRoutes'));
  app.use('/api/notifications', require('../src/routes/notificationRoutes'));
  app.use(require('../src/middleware/errorMiddleware'));
  server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/tickets';
  async function request(actor, method, url, body, expected = 200, key) {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(actor ? { 'X-Test-Actor': actor } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) });
    assert.equal(r.status, expected); return r.json();
  }
  const detail = async id => (await request('owner', 'GET', '/' + id)).ticket;
  const status = (id, value, actor = 'it', expected = 200) => request(actor, 'PATCH', '/' + id + '/status', value, expected);
  const send = (id, action, solutionId, reason, actor = 'owner', expected = 200, key = randomUUID()) => request(actor, 'POST', '/' + id + '/' + action,
    { solutionId, ...(reason === undefined ? {} : { reason }) }, expected, key);
  async function fixture(final = 'RESOLVED') {
    const { ticket } = await request('owner', 'POST', '', { title: '[STAGE2 TEST] confirmation', description: 'Isolated database fixture.' }, 201);
    if (final === 'NEW') return detail(ticket.id);
    await request('it', 'PATCH', '/' + ticket.id + '/accept', {});
    if (final === 'RECEIVED') return detail(ticket.id);
    await status(ticket.id, { status: 'IN_PROGRESS' });
    if (final === 'IN_PROGRESS') return detail(ticket.id);
    await status(ticket.id, { status: 'RESOLVED', solution: 'First solution, test only.' });
    return detail(ticket.id);
  }
  async function state(id) {
    return {
      ticket: (await pool.execute('SELECT * FROM tickets WHERE id=?', [id]))[0][0],
      history: (await pool.execute('SELECT * FROM ticket_history WHERE ticket_id=? ORDER BY id', [id]))[0],
      solutions: (await pool.execute('SELECT * FROM ticket_solutions WHERE ticket_id=? ORDER BY id', [id]))[0],
      feedback: (await pool.execute('SELECT * FROM ticket_feedback WHERE ticket_id=? ORDER BY id', [id]))[0],
    };
  }
  let closed, returned, returnKey;
  await check('Owner confirms latest solution: CLOSED + actor/time + history atomically', async () => {
    closed = await fixture(); const key = randomUUID();
    const r = await send(closed.id, 'confirm', closed.current_resolution.id, undefined, 'owner', 200, key);
    const saved = await state(closed.id);
    assert.equal(saved.ticket.status, 'CLOSED'); assert.equal(saved.feedback.length, 1);
    assert.equal(saved.feedback[0].actor_id, actors.owner.id); assert.ok(saved.feedback[0].created_at);
    assert.equal(saved.feedback[0].history_id, saved.history.at(-1).id); assert.equal(r.replayed, false);
    const again = await send(closed.id, 'confirm', closed.current_resolution.id, undefined, 'owner', 200, key);
    assert.equal(again.replayed, true); assert.deepEqual(await state(closed.id), saved);
  });
  await check('Owner rework stores reason and durable flag, preserving assignee/priority/versions', async () => {
    returned = await fixture(); await request('admin', 'PATCH', '/' + returned.id + '/priority', { priority: 'HIGH' });
    const before = await state(returned.id); returnKey = randomUUID();
    await send(returned.id, 'rework', returned.current_resolution.id, '  Still failing in the test.  ', 'owner', 200, returnKey);
    const after = await state(returned.id);
    assert.equal(after.ticket.status, 'IN_PROGRESS'); assert.equal(after.ticket.assigned_to, before.ticket.assigned_to);
    assert.equal(after.ticket.priority, 'HIGH'); assert.deepEqual(after.solutions, before.solutions);
    assert.equal(after.feedback[0].reason, 'Still failing in the test.');
    const view = await detail(returned.id); assert.equal(view.needs_rework, true);
    assert.equal(view.history.at(-1).feedback_reason, 'Still failing in the test.');
    const list = await request('it', 'GET', ''); assert.equal(Boolean(list.tickets.find(t => t.id === returned.id).needs_rework), true);
  });
  await check('Missing/blank/oversized reason, invalid version/key and extra fields rejected', async () => {
    const t = await fixture(), before = await state(t.id);
    for (const reason of [undefined, '', '   ', 'x'.repeat(4001), 42]) await send(t.id, 'rework', t.current_resolution.id, reason, 'owner', 400);
    await send(t.id, 'confirm', '1', undefined, 'owner', 400);
    await request('owner', 'POST', '/' + t.id + '/confirm', { solutionId: t.current_resolution.id }, 400);
    await send(t.id, 'confirm', t.current_resolution.id, 'not allowed', 'owner', 400);
    assert.deepEqual(await state(t.id), before);
  });
  await check('Other EMPLOYEE, IT, ADMIN and anonymous requests cannot impersonate owner', async () => {
    const t = await fixture(), before = await state(t.id);
    for (const actor of ['other', 'it', 'admin', null]) {
      await send(t.id, 'confirm', t.current_resolution.id, undefined, actor, actor ? 403 : 401);
      await send(t.id, 'rework', t.current_resolution.id, 'Not owner.', actor, actor ? 403 : 401);
    }
    assert.deepEqual(await state(t.id), before);
  });
  await check('NEW/RECEIVED/IN_PROGRESS and CLOSED reject new feedback', async () => {
    for (const value of ['NEW', 'RECEIVED', 'IN_PROGRESS']) {
      const t = await fixture(value), before = await state(t.id);
      await send(t.id, 'confirm', closed.current_resolution.id, undefined, 'owner', 409);
      assert.deepEqual(await state(t.id), before);
    }
    const before = await state(closed.id);
    await send(closed.id, 'confirm', closed.current_resolution.id, undefined, 'owner', 409);
    await send(closed.id, 'rework', closed.current_resolution.id, 'Too late.', 'owner', 409);
    assert.deepEqual(await state(closed.id), before);
  });
  await check('Same key/body concurrent requests acknowledge one durable feedback only', async () => {
    const t = await fixture(), key = randomUUID();
    const replies = await Promise.all([1,2].map(() => send(t.id, 'rework', t.current_resolution.id, 'Same request.', 'owner', 200, key)));
    assert.deepEqual(replies.map(r => r.replayed).sort(), [false,true]);
    const saved = await state(t.id); assert.equal(saved.feedback.length, 1); assert.equal(saved.history.length, 5);
  });
  await check('Different-key concurrent decisions: one wins, the other gets 409', async () => {
    const t = await fixture();
    const replies = await Promise.all(['confirm','rework'].map(action => fetch(base + '/' + t.id + '/' + action, { method: 'POST', headers: { 'Content-Type':'application/json','X-Test-Actor':'owner','Idempotency-Key':randomUUID() }, body: JSON.stringify({solutionId:t.current_resolution.id,...(action==='rework'?{reason:'Concurrent decision.'}:{})}) })));
    assert.deepEqual(replies.map(r => r.status).sort(), [200,409]); await Promise.all(replies.map(r=>r.arrayBuffer()));
    const saved = await state(t.id); assert.equal(saved.feedback.length, 1); assert.equal(saved.history.length, 5);
  });
  await check('Reusing key with altered reason/action is a conflict without writes', async () => {
    const before = await state(returned.id);
    await send(returned.id, 'rework', returned.current_resolution.id, 'Changed payload.', 'owner', 409, returnKey);
    await send(returned.id, 'confirm', returned.current_resolution.id, undefined, 'owner', 409, returnKey);
    assert.deepEqual(await state(returned.id), before);
  });
  await check('Old-version requests/replays rejected after new IT solution; old versions survive', async () => {
    const before = await state(returned.id);
    await status(returned.id, {status:'RESOLVED',solution:'Second solution, test only.'});
    const newer = await detail(returned.id); assert.notEqual(newer.current_resolution.id, returned.current_resolution.id);
    assert.equal(newer.needs_rework, false);
    const saved = await state(returned.id); assert.deepEqual(saved.solutions[0], before.solutions[0]);
    const r = await send(returned.id, 'rework', returned.current_resolution.id, 'Still failing in the test.', 'owner', 409, returnKey);
    assert.equal(r.code, 'TICKET_SOLUTION_STALE');
    await send(returned.id, 'confirm', returned.current_resolution.id, undefined, 'owner', 409);
    assert.deepEqual(await state(returned.id), saved);
    await send(returned.id, 'confirm', newer.current_resolution.id);
  });
  await check('Old /status cannot bypass owner confirmation/rework, even for ADMIN', async () => {
    const t = await fixture(), before = await state(t.id);
    for (const actor of ['it','admin']) for (const next of ['CLOSED','IN_PROGRESS']) await status(t.id, {status:next}, actor, 409);
    await status(t.id, {status:'CLOSED'}, 'owner', 403);
    assert.deepEqual(await state(t.id), before);
  });
  await check('Feedback INSERT failure rolls back Ticket and history', async () => {
    const t = await fixture(), before = await state(t.id), originalGet = pool.getConnection;
    pool.getConnection = async function () { const c = await originalGet.call(this); return new Proxy(c, {get(target,key) {
      if(key==='execute') return (sql,args)=>sql.startsWith('INSERT INTO ticket_feedback') ? Promise.reject(Object.assign(new Error('test'),{code:'TEST_FAILURE'})) : target.execute(sql,args);
      return typeof target[key]==='function'?target[key].bind(target):target[key];
    }}); };
    try { await send(t.id, 'rework', t.current_resolution.id, 'Must rollback.', 'owner', 500); } finally { pool.getConnection=originalGet; }
    assert.deepEqual(await state(t.id), before);
  });
  await check('Idempotency survives model reload (no in-memory replay cache)', async () => {
    const t=await fixture(),key=randomUUID(); await send(t.id,'confirm',t.current_resolution.id,undefined,'owner',200,key);
    delete require.cache[require.resolve('../src/models/ticketModel')]; delete require.cache[require.resolve('../src/models/ticketFeedbackModel')];
    const model=require('../src/models/ticketModel'), before=await state(t.id);
    const replay=await model.respond(actors.owner,t.id,{type:'CONFIRM',solutionId:t.current_resolution.id,reason:null,requestKey:key});
    assert.equal(replay.replayed,true); assert.deepEqual(await state(t.id),before);
  });
  await check('EMPLOYEE response excludes internal notes and request keys; public reason remains text', async () => {
    const t=await fixture();
    await pool.execute('INSERT INTO ticket_history (ticket_id,actor_id,old_status,new_status,note) VALUES (?,?,?,?,?)',[t.id,actors.admin.id,'RESOLVED','RESOLVED','INTERNAL_ONLY_SENTINEL']);
    const view=await detail(t.id); assert.equal(JSON.stringify(view).includes('INTERNAL_ONLY_SENTINEL'),false);
    const manager=await request('admin','GET','/'+t.id);assert.equal(JSON.stringify(manager).includes('INTERNAL_ONLY_SENTINEL'),true);
    await send(t.id,'rework',t.current_resolution.id,'<img src=x onerror=alert(1)>');
    const after=await detail(t.id);assert.equal(after.history.at(-1).feedback_reason,'<img src=x onerror=alert(1)>');
    assert.equal(JSON.stringify(after).includes('request_key'),false);
  });
  if(process.argv.includes('--stage3'))await require('./ticket-operations-stage3.cjs').runChecks({check,pool,actors,request,status,send,fixture,detail,state,base});
  await check('Original copied rows, TKT-000149, and primary database remain unchanged', async () => {
    for (const [table, before] of Object.entries(original)) {
      const ids=new Set(before.map(r=>r.id)),[after]=await pool.query('SELECT * FROM '+table+' ORDER BY id');
      assert.deepEqual(after.filter(r=>ids.has(r.id)),before);
    }
    await db.verifySource(backup);
    const primary=await db.connect();try{const[[row]]=await primary.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications')");assert.equal(row.n,0);}finally{await primary.end();}
  });
  fs.writeFileSync(path.join(backup.dir,name+(process.argv.includes('--stage3')?'.stage3-tests.json':'.stage2-tests.json')),JSON.stringify({database:name,passed,checks,primaryUnchanged:true},null,2),{flag:'wx'});
  console.log(JSON.stringify({passed,database:name,primaryUnchanged:true}));
}
run().catch(e=>{console.error(JSON.stringify({failed:true,step,code:e.code||'TEST_FAILED',database:name,passed}));process.exitCode=1;})
  .finally(async()=>{if(server)await new Promise(resolve=>server.close(resolve));if(pool)await pool.end();});
