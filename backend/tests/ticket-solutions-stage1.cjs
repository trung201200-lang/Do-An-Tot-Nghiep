// Real MySQL, isolated restored database; real Ticket HTTP routes/controller/model.
// Authentication identities are injected ONLY in this test process (no real JWT).
// Never drops databases, deletes fixtures, or writes to it_support_rag.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { ensure, restoreTest, connect, config, verifySource, assertTest } = require('../tools/ticket-stage1-database.cjs');
const { migrate } = require('../tools/migrate-ticket-solutions.cjs');
const { migrateFeedback } = require('../tools/migrate-ticket-feedback.cjs');
const { migrateOperations } = require('../tools/migrate-ticket-operations.cjs');

let label = 'initialization', server, pool, database, backup, passed = 0;
const results = [];
async function check(name, work) {
  label = name; await work(); passed++; results.push({ name, pass: true }); console.log('PASS ' + name);
}
async function run() {
  ensure(process.argv.length === 4 && process.argv[2] === '--backup-dir', 'USAGE_BACKUP_DIR');
  const restored = await restoreTest(process.argv[3]);
  database = restored.name; backup = restored.backup;
  console.log(JSON.stringify({ testDatabase: database, restoredDataAndSchemaVerified: true }));
  pool = mysql.createPool({ ...config(), database, connectionLimit: 4 });
  const original = {};
  for (const table of Object.keys(backup.manifest.tables)) original[table] = (await pool.query('SELECT * FROM ' + table + ' ORDER BY id'))[0];
  const oldRowsUnchanged = async () => {
    for (const [table, before] of Object.entries(original)) {
      const ids = new Set(before.map(row => row.id));
      const [after] = await pool.query('SELECT * FROM ' + table + ' ORDER BY id');
      assert.deepEqual(after.filter(row => ids.has(row.id)), before);
    }
  };
  await check('Migration refuses the primary database before DDL/DML', async () => {
    const source = await connect();
    try { await assert.rejects(migrate(source), { code: 'TEST_DATABASE_GUARD' }); } finally { await source.end(); }
  });
  await check('Migration creates table and preserves exact legacy solutions with unknown authorship', async () => {
    const c = await pool.getConnection();
    try { await assertTest(c); await migrate(c); } finally { c.release(); }
    const [rows] = await pool.query('SELECT * FROM ticket_solutions ORDER BY ticket_id,version');
    const expected = original.tickets.filter(t => t.solution != null && t.solution.length > 0);
    assert.equal(rows.length, expected.length);
    for (const ticket of expected) {
      const row = rows.find(s => s.ticket_id === ticket.id);
      assert.equal(row.version, 0); assert.equal(row.content, ticket.solution);
      assert.equal(row.author_id, null); assert.equal(row.authored_at, null);
      assert.equal(row.source, 'LEGACY_SNAPSHOT'); assert.ok(row.recorded_at);
    }
    await oldRowsUnchanged();
  });
  await check('Migration rerun does not duplicate or rewrite snapshots', async () => {
    const [before] = await pool.query('SELECT * FROM ticket_solutions ORDER BY id');
    const c = await pool.getConnection();
    try { assert.equal((await migrate(c)).snapshotsInserted, 0); } finally { c.release(); }
    assert.deepEqual((await pool.query('SELECT * FROM ticket_solutions ORDER BY id'))[0], before);
  });

  // Stage 2 blocks the old close/reopen bypass. Preservation tests now use owner feedback.
  const migrationConnection = await pool.getConnection();
  try { await migrateFeedback(migrationConnection); await migrateOperations(migrationConnection); } finally { migrationConnection.release(); }
  const users = {};
  for (const [key, role] of [['employee', 'EMPLOYEE'], ['it', 'IT'], ['otherIt', 'IT'], ['admin', 'ADMIN']]) {
    const [inserted] = await pool.execute('INSERT INTO users (name,email,password,role,status) VALUES (?,?,?,?,?)',
      ['Stage 1 test ' + key, key.toLowerCase() + '@ticket-stage1.invalid', 'NOT_A_LOGIN_HASH_TEST_DATABASE_ONLY', role, 'ACTIVE']);
    users[key] = { id: inserted.insertId, name: 'Stage 1 test ' + key, role, status: 'ACTIVE' };
  }
  // Override before requiring the real route/model. The live app/server is never imported.
  const dbPath = require.resolve('../src/config/db');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: pool };
  const authPath = require.resolve('../src/middleware/authMiddleware');
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports(req, res, next) {
    const key = req.get('X-Stage1-Actor');
    if (!Object.hasOwn(users, key || '')) return res.status(401).json({ success: false });
    req.user = users[key]; next();
  } };
  const express = require('express'), app = express();
  app.use(express.json()); app.use('/api/tickets', require('../src/routes/ticketRoutes'));
  app.use(require('../src/middleware/errorMiddleware'));
  server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/tickets';
  async function request(actor, method, suffix, body, status = 200) {
    const response = await fetch(base + suffix, { method, headers: { 'Content-Type': 'application/json', ...(actor ? { 'X-Stage1-Actor': actor } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, status);
    return response.json();
  }
  const patch = (ticket, body, actor = 'it', status = 200) => request(actor, 'PATCH', '/' + ticket.id + '/status', body, status);
  async function ownerFeedback(ticket, action) {
    const detail = (await request('employee', 'GET', '/' + ticket.id)).ticket;
    const response = await fetch(base + '/' + ticket.id + '/' + action, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Stage1-Actor': 'employee', 'Idempotency-Key': require('node:crypto').randomUUID(),
    }, body: JSON.stringify({ solutionId: detail.current_resolution.id, ...(action === 'rework' ? { reason: 'Stage 1 regression: needs another attempt.' } : {}) }) });
    assert.equal(response.status, 200); await response.json();
  }
  async function readyTicket() {
    const { ticket } = await request('employee', 'POST', '', { title: '[STAGE1-TEST] solution history', description: 'Synthetic fixture on isolated test database.' }, 201);
    await request('it', 'PATCH', '/' + ticket.id + '/accept', {});
    await patch(ticket, { status: 'IN_PROGRESS' }); return ticket;
  }
  const state = async ticket => ({
    ticket: (await pool.execute('SELECT * FROM tickets WHERE id=?', [ticket.id]))[0][0],
    history: (await pool.execute('SELECT * FROM ticket_history WHERE ticket_id=? ORDER BY id', [ticket.id]))[0],
    solutions: (await pool.execute('SELECT * FROM ticket_solutions WHERE ticket_id=? ORDER BY version', [ticket.id]))[0],
  });
  const first = await readyTicket(); let initialVersion;
  await check('Assigned IT resolves first time; API and MySQL agree with version 1', async () => {
    const { ticket } = await patch(first, { status: 'RESOLVED', solution: 'First synthetic solution.' });
    const saved = await state(first); assert.equal(ticket.status, 'RESOLVED'); assert.equal(saved.ticket.solution, ticket.solution);
    assert.equal(saved.solutions.length, 1); initialVersion = saved.solutions[0];
    assert.equal(initialVersion.version, 1); assert.equal(initialVersion.content, ticket.solution);
    assert.equal(initialVersion.author_id, users.it.id); assert.equal(initialVersion.source, 'IT_SUBMISSION');
    assert.ok(initialVersion.authored_at); assert.equal(saved.history.at(-1).actor_id, users.it.id);
  });
  await check('Reopen preserves solution, assignee, priority and saved versions', async () => {
    const before = await state(first);
    await ownerFeedback(first, 'rework');
    const after = await state(first);
    for (const key of ['solution', 'assigned_to', 'priority']) assert.equal(after.ticket[key], before.ticket[key]);
    assert.deepEqual(after.solutions, before.solutions);
  });
  await check('ADMIN cannot overwrite via old status endpoint; all records stay identical', async () => {
    const before = await state(first);
    await patch(first, { status: 'RESOLVED', solution: 'Unauthorized replacement.' }, 'admin', 403);
    assert.deepEqual(await state(first), before);
  });
  await check('Other IT, EMPLOYEE and missing identity cannot submit solutions', async () => {
    const before = await state(first);
    for (const actor of ['otherIt', 'employee']) await patch(first, { status: 'RESOLVED', solution: 'Unauthorized.' }, actor, 403);
    await patch(first, { status: 'RESOLVED', solution: 'Unauthorized.' }, null, 401);
    assert.deepEqual(await state(first), before);
  });
  await check('ADMIN cannot smuggle solution into reopen or priority requests', async () => {
    const before = await state(first);
    await patch(first, { status: 'IN_PROGRESS', solution: 'Unauthorized.' }, 'admin', 400);
    await request('admin', 'PATCH', '/' + first.id + '/priority', { priority: 'HIGH', solution: 'Unauthorized.' }, 400);
    assert.deepEqual(await state(first), before);
  });
  await check('Second IT solution appends version 2 and preserves version 1 exactly', async () => {
    await patch(first, { status: 'RESOLVED', solution: 'Second synthetic solution.' });
    const saved = await state(first);
    assert.equal(saved.solutions.length, 2); assert.deepEqual(saved.solutions[0], initialVersion);
    assert.equal(saved.solutions[1].version, 2); assert.equal(saved.solutions[1].author_id, users.it.id);
    assert.equal(saved.solutions[1].content, saved.ticket.solution);
    const { ticket } = await request('employee', 'GET', '/' + first.id);
    assert.equal(ticket.solution, saved.ticket.solution); assert.equal(ticket.history.length, saved.history.length);
  });
  await check('Repeated resolve is rejected without extra solution/history', async () => {
    const before = await state(first);
    await patch(first, { status: 'RESOLVED', solution: 'Second synthetic solution.' }, 'it', 409);
    assert.deepEqual(await state(first), before);
  });
  const racing = await readyTicket();
  await check('Concurrent resolve serializes; exactly one version/history is added', async () => {
    const before = await state(racing);
    const replies = await Promise.all([1, 2].map(i => fetch(base + '/' + racing.id + '/status', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Stage1-Actor': 'it' }, body: JSON.stringify({ status: 'RESOLVED', solution: 'Concurrent fixture ' + i }) })));
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
    await Promise.all(replies.map(r => r.arrayBuffer()));
    const after = await state(racing);
    assert.equal(after.solutions.length, 1); assert.equal(after.history.length, before.history.length + 1);
  });
  const rollback = await readyTicket();
  async function failStatement(prefix, work) {
    const originalGet = pool.getConnection;
    pool.getConnection = async function () {
      const connection = await originalGet.call(this);
      return new Proxy(connection, { get(target, key) {
        if (key === 'execute') return (sql, params) => {
          if (sql.trim().startsWith(prefix)) return Promise.reject(Object.assign(new Error('Injected test failure'), { code: 'TEST_INJECTED_FAILURE' }));
          return target.execute(sql, params);
        };
        return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
      } });
    };
    try { await work(); } finally { pool.getConnection = originalGet; }
  }
  await check('History failure rolls back solution insert AND ticket update', async () => {
    const before = await state(rollback);
    await failStatement('INSERT INTO ticket_history', () => patch(rollback, { status: 'RESOLVED', solution: 'Must roll back.' }, 'it', 500));
    assert.deepEqual(await state(rollback), before);
  });
  await check('Solution insert failure leaves ticket/history untouched', async () => {
    const before = await state(rollback);
    await failStatement('INSERT INTO ticket_solutions', () => patch(rollback, { status: 'RESOLVED', solution: 'Must roll back.' }, 'it', 500));
    assert.deepEqual(await state(rollback), before);
  });
  await check('Uncaptured legacy solution is preserved before first replacement', async () => {
    const [row] = await pool.execute('INSERT INTO tickets (code,title,description,status,created_by,assigned_to,solution) VALUES (?,?,?,?,?,?,?)',
      ['STAGE1-LEGACY', 'Legacy fixture', 'Test database only', 'IN_PROGRESS', users.employee.id, users.it.id, '  Original legacy text  ']);
    const ticket = { id: row.insertId };
    await patch(ticket, { status: 'RESOLVED', solution: 'New IT solution.' });
    const saved = await state(ticket);
    assert.deepEqual(saved.solutions.map(s => s.version), [0, 1]);
    assert.equal(saved.solutions[0].content, '  Original legacy text  ');
    assert.equal(saved.solutions[0].author_id, null); assert.equal(saved.solutions[0].authored_at, null);
  });
  await check('Migration after live test submissions never captures current text as a fake legacy version', async () => {
    const [before] = await pool.query('SELECT * FROM ticket_solutions ORDER BY id');
    const c = await pool.getConnection();
    try { assert.equal((await migrate(c)).snapshotsInserted, 0); } finally { c.release(); }
    assert.deepEqual((await pool.query('SELECT * FROM ticket_solutions ORDER BY id'))[0], before);
  });
  await check('Database rejects duplicate versions and false legacy authorship', async () => {
    await assert.rejects(pool.execute('INSERT INTO ticket_solutions (ticket_id,version,content,author_id,authored_at,source) VALUES (?,1,?,?,CURRENT_TIMESTAMP,?)',
      [first.id, 'Duplicate', users.it.id, 'IT_SUBMISSION']), { code: 'ER_DUP_ENTRY' });
    await assert.rejects(pool.execute('INSERT INTO ticket_solutions (ticket_id,version,content,author_id,authored_at,source) VALUES (?,0,?,?,NULL,?)',
      [first.id, 'False attribution', users.it.id, 'LEGACY_SNAPSHOT']), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
  });
  await check('ADMIN priority preserved; old close/reopen blocked; owner closes; CLOSED stays final', async () => {
    await request('admin', 'PATCH', '/' + first.id + '/priority', { priority: 'HIGH' });
    await patch(first, { status: 'CLOSED' }, 'admin', 409);
    await patch(first, { status: 'IN_PROGRESS' }, 'admin', 409);
    await ownerFeedback(first, 'confirm');
    const before = await state(first);
    await patch(first, { status: 'IN_PROGRESS' }, 'admin', 409);
    await request('admin', 'PATCH', '/' + first.id + '/priority', { priority: 'LOW' }, 409);
    assert.deepEqual(await state(first), before);
  });
  await check('Copied original rows including TKT-000149 and its nine history entries remain unchanged', async () => {
    await oldRowsUnchanged();
    const target = original.tickets.find(t => t.code === 'TKT-000149');
    assert.ok(target);
    const saved = await state(target);
    assert.equal(saved.ticket.solution, target.solution);
    assert.equal(saved.history.length, original.ticket_history.filter(h => h.ticket_id === target.id).length);
    assert.equal(saved.solutions.length, 1); assert.equal(saved.solutions[0].source, 'LEGACY_SNAPSHOT');
  });
  await check('Primary database data/schema still match verified backup; no migration applied', async () => {
    await verifySource(backup);
    const c = await connect();
    try {
      const [[row]] = await c.query("SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_solutions'");
      assert.equal(row.count, 0);
    } finally { await c.end(); }
  });
  const report = { database, mode: 'REAL_MYSQL_ISOLATED_HTTP_WITH_INJECTED_AUTH', passed, results, primaryUnchanged: true };
  fs.writeFileSync(path.join(backup.dir, database + '.tests.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ passed, database, primaryUnchanged: true }));
}
run().catch(error => {
  // No assertion payload, SQL, stack, account rows or database content in logs.
  console.error(JSON.stringify({ failed: true, step: label, code: error.code || 'TEST_FAILED', database, passed }));
  process.exitCode = 1;
}).finally(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) await pool.end();
});
