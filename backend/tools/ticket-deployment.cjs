// Independent deployment engine. Dry-run performs SELECT/SHOW only.
// No use of, or override for, the existing test migration guards.
const fs = require('node:fs');
const path = require('node:path');
const db = require('./ticket-stage1-database.cjs');
const { ensure } = db;
const contractFile = path.join(__dirname, 'ticket-schema-contract.json');
const stripCounter = ddl => db.normalizeDDL(ddl).replace(/ AUTO_INCREMENT=\d+/g, '');
function contract() {
  const value = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
  ensure(value.format === 1, 'SCHEMA_CONTRACT_INVALID');
  for (const [id, m] of Object.entries(value.migrations)) {
    ensure(['005','006','007'].includes(id) && /^[0-9]{3}_[a-z_]+\.sql$/.test(m.file), 'SCHEMA_CONTRACT_INVALID');
    ensure(db.digest(fs.readFileSync(path.resolve(__dirname, '../../database/migrations', m.file))) === m.sha256, 'MIGRATION_CHECKSUM_CHANGED');
  }
  return value;
}
async function target(connection, database, mode) {
  ensure((mode === 'main' && database === db.SOURCE) || (mode === 'test' && db.TEST_NAME.test(database)), 'DEPLOY_TARGET_GUARD');
  const [[row]] = await connection.query('SELECT DATABASE() AS name, VERSION() AS version');
  ensure(row.name === database && /^8\.0\./.test(row.version), 'DEPLOY_CONNECTION_GUARD');
}
async function inspect(connection) {
  const expected = contract(), actual = await db.schema(connection);
  for (const t of db.TABLES) ensure(stripCounter(actual[t]) === expected.base[t], 'BASE_SCHEMA_MISMATCH');
  if (actual.ticket_solutions) ensure(stripCounter(actual.ticket_solutions) === expected.stages['005'], 'SOLUTION_SCHEMA_MISMATCH');
  let feedback = null;
  if (actual.ticket_feedback) {
    ensure(actual.ticket_solutions, 'MIGRATION_DEPENDENCY_MISSING');
    const ddl = stripCounter(actual.ticket_feedback);
    feedback = ddl === expected.stages['006'] ? '006' : ddl === expected.stages['007'].ticket_feedback ? '007' : null;
    ensure(feedback, 'FEEDBACK_SCHEMA_MISMATCH');
  }
  for (const t of ['ticket_assignments','ticket_notifications']) if (actual[t]) {
    ensure(feedback === '007' && (t !== 'ticket_notifications' || actual.ticket_assignments), 'MIGRATION_DEPENDENCY_MISSING');
    ensure(stripCounter(actual[t]) === expected.stages['007'][t], 'OPERATIONS_SCHEMA_MISMATCH');
  }
  let pendingSnapshots = null;
  if (actual.ticket_solutions) {
    const [[row]] = await connection.query('SELECT COUNT(*) AS n FROM tickets t WHERE t.solution IS NOT NULL AND OCTET_LENGTH(t.solution)>0 AND NOT EXISTS (SELECT 1 FROM ticket_solutions s WHERE s.ticket_id=t.id)');
    pendingSnapshots = Number(row.n);
    // A pending legacy backfill after later migrations is unexpected. Do not invent history.
    ensure(!feedback || pendingSnapshots === 0, 'LATE_LEGACY_SNAPSHOT_REQUIRED');
  }
  const steps = [];
  if (!actual.ticket_solutions) steps.push('005-create');
  if (pendingSnapshots === null || pendingSnapshots > 0) steps.push('005-snapshot');
  if (!actual.ticket_feedback) steps.push('006-create');
  if (feedback !== '007') steps.push('007-feedback');
  if (!actual.ticket_assignments) steps.push('007-assignments');
  if (!actual.ticket_notifications) steps.push('007-notifications');
  return { tables: Object.keys(actual), feedbackSchema: feedback, pendingSnapshots, steps, complete: steps.length === 0 };
}
async function capacity(connection) {
  const [[dirs]] = await connection.query('SELECT @@datadir AS dataDir,@@tmpdir AS tempDir,@@log_bin_basename AS binlog');
  const [[size]] = await connection.query('SELECT COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) AS bytes,COALESCE(MAX(DATA_LENGTH+INDEX_LENGTH),0) AS largest FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
  const bytes = Number(size.bytes), largest = Number(size.largest);
  // Project policy, not a MySQL vendor minimum: reserve for two copies, table
  // rebuild, binlog/redo growth and operational headroom. Reassess for load.
  const minimumBytes = Math.max(5 * 2**30, 3 * bytes + 2 * largest + 2**30);
  const locations = [];
  for (const [kind, raw] of Object.entries(dirs)) {
    ensure(typeof raw === 'string' && raw.length > 0, 'STORAGE_LOCATION_UNKNOWN');
    const paths = kind === 'tempDir' ? raw.split(';') : [raw];
    for (const location of paths) {
      const volume = path.parse(location).root;
      ensure(volume, 'STORAGE_LOCATION_UNKNOWN');
      const stat = fs.statfsSync(volume);
      locations.push({ kind, volume, freeBytes: stat.bavail * stat.bsize, minimumBytes });
    }
  }
  return { databaseBytes: bytes, largestTableBytes: largest, minimumBytes, locations, pass: locations.every(v => v.freeBytes >= minimumBytes) };
}
function statements(id) {
  const m = contract().migrations[id];
  return fs.readFileSync(path.resolve(__dirname, '../../database/migrations', m.file), 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
}
async function applyStep(c, step) {
  if (step === '005-snapshot') {
    await c.beginTransaction();
    try {
      const [r] = await c.query(statements('005')[1]);
      const state = await inspect(c);
      ensure(state.pendingSnapshots === 0, 'LEGACY_BACKFILL_INCOMPLETE');
      await c.commit(); return { snapshotsInserted: r.affectedRows };
    } catch (e) { await c.rollback(); throw e; }
  }
  const commands = { '005-create':['005',0], '006-create':['006',0], '007-feedback':['007',0], '007-assignments':['007',1], '007-notifications':['007',2] };
  ensure(Object.hasOwn(commands, step), 'UNKNOWN_MIGRATION_STEP');
  const [id, offset] = commands[step]; await c.query(statements(id)[offset]); return {};
}
function safeError(e) {
  const known = new Set(('SCHEMA_NOT_READY INSUFFICIENT_BACKUP_STORAGE SCHEMA_CONTRACT_INVALID MIGRATION_CHECKSUM_CHANGED DEPLOY_TARGET_GUARD DEPLOY_CONNECTION_GUARD BASE_SCHEMA_MISMATCH SOLUTION_SCHEMA_MISMATCH MIGRATION_DEPENDENCY_MISSING FEEDBACK_SCHEMA_MISMATCH OPERATIONS_SCHEMA_MISMATCH LATE_LEGACY_SNAPSHOT_REQUIRED STORAGE_LOCATION_UNKNOWN LEGACY_BACKFILL_INCOMPLETE UNKNOWN_MIGRATION_STEP LOCK_TIMEOUT_INVALID DEPLOY_CONFIRMATION_REQUIRED FRESH_MAIN_BACKUP_REQUIRED INSUFFICIENT_STORAGE INSUFFICIENT_TEST_STORAGE MIGRATION_ALREADY_RUNNING EXISTING_DATA_CHANGED BASE_SCHEMA_CHANGED TEST_HOOK_FORBIDDEN SOURCE_GUARD TEST_DATABASE_GUARD UNSUPPORTED_BACKUP_SCHEMA UNSUPPORTED_DATABASE_OBJECTS BACKUP_PATH_GUARD BACKUP_CHECKSUM_FAILED BACKUP_TABLE_MANIFEST_INVALID BACKUP_DATABASE_DIRECTIVE BACKUP_SOURCE_REFERENCE SOURCE_DATA_CHANGED SOURCE_SCHEMA_CHANGED SOURCE_SCHEMA_CHANGED_DURING_BACKUP BACKUP_DATABASE_GUARD SOURCE_CHANGED_DURING_BACKUP RESTORE_DATA_MISMATCH RESTORE_SCHEMA_MISMATCH BACKUP_NOT_RESTORE_VERIFIED BACKUP_VERIFICATION_INVALID MYSQL_CLIENT_NOT_FOUND MYSQL_CLIENT_FAILED RELEASE_PATH_GUARD RELEASE_MANIFEST_INVALID RELEASE_FILE_FORBIDDEN RELEASE_SYMLINK_FORBIDDEN RELEASE_CHECKSUM_FAILED WORKSPACE_RELEASE_MISMATCH RELEASE_FILESET_MISMATCH FRONTEND_BUILD_REQUIRED DUPLICATE_OPTION INVALID_OPTION UNKNOWN_OPTION EXPLICIT_MAIN_DATABASE_REQUIRED DEPLOY_ARTIFACTS_REQUIRED INTERACTIVE_CONFIRMATION_REQUIRED ER_LOCK_WAIT_TIMEOUT ER_LOCK_DEADLOCK ER_ACCESS_DENIED_ERROR ER_DBACCESS_DENIED_ERROR ER_BAD_DB_ERROR ER_NO_SUCH_TABLE ER_DISK_FULL ECONNREFUSED ECONNRESET ETIMEDOUT ENOENT EACCES ENOSPC SIMULATED_INTERRUPTION SIMULATED_BACKFILL_FAILURE').split(' '));
  const code = known.has(e?.code) ? e.code : 'DEPLOYMENT_FAILED';
  return { code }; // Never include message, SQL, stack, credentials or row contents.
}
async function run(connection, options) {
  const { database, mode, execute = false, lockTimeoutSeconds = 30, onStep = () => {}, afterStep } = options;
  await target(connection, database, mode);
  const initial = await inspect(connection);
  if (!execute) return { database, dryRun: true, ...initial, storage: await capacity(connection) };
  ensure(Number.isInteger(lockTimeoutSeconds) && lockTimeoutSeconds >= 1 && lockTimeoutSeconds <= 60, 'LOCK_TIMEOUT_INVALID');
  ensure(!afterStep || mode === 'test', 'TEST_HOOK_FORBIDDEN');
  if (mode === 'main') {
    // Only the interactive main CLI supplies these gates. Passing a DB name is insufficient.
    ensure(options.confirmation === 'DEPLOY it_support_rag 005-007 WRITES_STOPPED', 'DEPLOY_CONFIRMATION_REQUIRED');
    const backup = db.verifiedBackup(options.backupDirectory);
    ensure(backup.manifest.sourceDatabase === database && Date.now() - Date.parse(backup.manifest.createdAt) >= 0 && Date.now() - Date.parse(backup.manifest.createdAt) < 60 * 60 * 1000, 'FRESH_MAIN_BACKUP_REQUIRED');
    await db.verifySource(backup);
    require('./ticket-release.cjs').verifyRelease(options.releaseDirectory, true);
    ensure((await capacity(connection)).pass, 'INSUFFICIENT_STORAGE');
  } else {
    // Isolated tests may run below production headroom, never below 512 MiB.
    ensure((await capacity(connection)).locations.every(v => v.freeBytes >= 512 * 2**20), 'INSUFFICIENT_TEST_STORAGE');
  }
  const [[original]] = await connection.query('SELECT @@session.lock_wait_timeout AS seconds');
  let locked = false;
  const lockName = 'ticket-migration:' + database;
  const baseBefore = await db.snapshot(connection), schemaBefore = await db.schema(connection);
  const originalSolutions = schemaBefore.ticket_solutions ? (await connection.query('SELECT * FROM ticket_solutions ORDER BY id'))[0] : [];
  const steps = [];
  try {
    const [[lock]] = await connection.execute('SELECT GET_LOCK(?,0) AS acquired', [lockName]);
    ensure(Number(lock.acquired) === 1, 'MIGRATION_ALREADY_RUNNING'); locked = true;
    await connection.query('SET SESSION lock_wait_timeout=' + lockTimeoutSeconds);
    for (;;) {
      await target(connection, database, mode);
      const state = await inspect(connection), step = state.steps[0];
      if (!step) break;
      const started = Date.now();
      const result = await applyStep(connection, step);
      // Full DDL contract checked after every statement, including a partial 007.
      await inspect(connection);
      const event = { step, ok: true, elapsedMs: Date.now() - started, ...result };
      steps.push(event); onStep(event);
      if (afterStep) { ensure(mode === 'test', 'TEST_HOOK_FORBIDDEN'); await afterStep(step); }
    }
    const after = await db.snapshot(connection), afterSchema = await db.schema(connection);
    for (const t of Object.keys(baseBefore)) {
      // The only allowed backfill is ticket_solutions; all other existing rows stay intact.
      if (t !== 'ticket_solutions') ensure(JSON.stringify(baseBefore[t]) === JSON.stringify(after[t]), 'EXISTING_DATA_CHANGED');
    }
    for (const t of db.TABLES) ensure(db.normalizeDDL(schemaBefore[t]) === db.normalizeDDL(afterSchema[t]), 'BASE_SCHEMA_CHANGED');
    if (originalSolutions.length) {
      const ids = new Set(originalSolutions.map(s => s.id));
      const [rows] = await connection.query('SELECT * FROM ticket_solutions ORDER BY id');
      ensure(JSON.stringify(rows.filter(s => ids.has(s.id))) === JSON.stringify(originalSolutions), 'EXISTING_DATA_CHANGED');
    }
    return { database, dryRun: false, complete: true, steps };
  } finally {
    if (locked) {
      try { await connection.query('SET SESSION lock_wait_timeout=' + Number(original.seconds)); }
      finally { await connection.execute('SELECT RELEASE_LOCK(?)', [lockName]); }
    }
  }
}
module.exports = { contract, inspect, target, capacity, run, safeError, stripCounter };
