// Local backup/restore helpers. Never restore into, migrate, or write the source DB.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const mysql = require('mysql2/promise');

const SOURCE = 'it_support_rag';
const TABLES = ['knowledge_articles', 'ticket_history', 'tickets', 'users'];
const EXTENDED_TABLES = [...TABLES, 'ticket_solutions', 'ticket_feedback', 'ticket_assignments', 'ticket_notifications'].sort();
const ROOT = path.resolve(__dirname, '../.cache/ticket-stage1-backups');
const TEST_NAME = /^it_support_rag_ticket_test_[0-9]+_[a-f0-9]{6}$/;
function ensure(condition, code) { if (!condition) throw Object.assign(new Error(code), { code }); }
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const normalizeDDL = ddl => ddl.replace(/ CHARACTER SET utf8mb4(?= COLLATE utf8mb4_)/g, '');
const sameSchema = (a, b) => JSON.stringify(Object.fromEntries(Object.keys(a).sort().map(t => [t, normalizeDDL(a[t])]))) === JSON.stringify(Object.fromEntries(Object.keys(b).sort().map(t => [t, normalizeDDL(b[t])])));

function config() {
  const log = console.log;
  try { console.log = () => {}; require('../src/config/env'); } finally { console.log = log; }
  ensure(process.env.DB_NAME === SOURCE && ['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST), 'SOURCE_GUARD');
  return { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, dateStrings: true, timezone: 'Z', charset: 'utf8mb4' };
}
function executable(name) {
  const candidates = [process.env.MYSQL_BIN_DIR && path.join(process.env.MYSQL_BIN_DIR, name + '.exe'),
    path.join('C:/Program Files/MySQL/MySQL Server 8.0/bin', name + '.exe')].filter(Boolean);
  const found = candidates.find(file => fs.existsSync(file));
  ensure(found, 'MYSQL_CLIENT_NOT_FOUND'); return found;
}
function runClient(name, args, input) {
  const c = config();
  const result = spawnSync(executable(name), ['--host=' + c.host, '--port=' + c.port, '--user=' + c.user,
    '--protocol=TCP', '--default-character-set=utf8mb4', ...args], {
    env: { ...process.env, MYSQL_PWD: c.password }, input, windowsHide: true, maxBuffer: 1024 * 1024,
  });
  // Do not print stderr: client diagnostics may include account/connection details.
  ensure(!result.error && result.status === 0, 'MYSQL_CLIENT_FAILED');
}
async function connect(database = SOURCE) { return mysql.createConnection({ ...config(), database }); }
async function inventory(connection) {
  const [rows] = await connection.query('SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
  const names = rows.map(r => r.name);
  ensure(TABLES.every(t => names.includes(t)) && names.every(t => EXTENDED_TABLES.includes(t)) && rows.every(r => r.engine === 'InnoDB' && r.type === 'BASE TABLE'), 'UNSUPPORTED_BACKUP_SCHEMA');
  // Unknown executable objects require a separate restore/security review.
  for (const [table, column] of [['TRIGGERS','TRIGGER_SCHEMA'], ['ROUTINES','ROUTINE_SCHEMA'], ['EVENTS','EVENT_SCHEMA']]) {
    const [[row]] = await connection.query(`SELECT COUNT(*) AS n FROM information_schema.${table} WHERE ${column}=DATABASE()`);
    ensure(Number(row.n) === 0, 'UNSUPPORTED_DATABASE_OBJECTS');
  }
  return names;
}
async function snapshot(connection) {
  const result = {};
  for (const table of await inventory(connection)) {
    const [rows] = await connection.query('SELECT * FROM ' + table + ' ORDER BY id');
    result[table] = { count: rows.length, sha256: digest(JSON.stringify(rows)) };
  }
  return result;
}
async function schema(connection) {
  // SHOW CREATE includes live AUTO_INCREMENT, column defaults, indexes, FKs and
  // CHECK clauses/enforcement. Do not read cached information_schema statistics.
  const result = {};
  for (const table of await inventory(connection)) result[table] = (await connection.query('SHOW CREATE TABLE `' + table + '`'))[0][0]['Create Table'];
  return result;
}
async function checkBackupStorage(connection) {
  const [[dirs]] = await connection.query('SELECT @@datadir AS dataDir,@@tmpdir AS tempDir,@@log_bin_basename AS binlog');
  for (const value of Object.values(dirs)) {
    ensure(typeof value === 'string' && value.length > 0, 'STORAGE_LOCATION_UNKNOWN');
    for (const item of value.split(';')) {
      const root = path.parse(item).root;
      ensure(root, 'STORAGE_LOCATION_UNKNOWN');
      const stat = fs.statfsSync(root);
      ensure(stat.bavail * stat.bsize >= 512 * 2**20, 'INSUFFICIENT_BACKUP_STORAGE');
    }
  }
  fs.mkdirSync(ROOT, { recursive: true });
  const stat = fs.statfsSync(ROOT);
  ensure(stat.bavail * stat.bsize >= 512 * 2**20, 'INSUFFICIENT_BACKUP_STORAGE');
}
function readBackup(directory) {
  const dir = fs.realpathSync(directory), root = fs.realpathSync(ROOT);
  const relative = path.relative(root, dir);
  ensure(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'BACKUP_PATH_GUARD');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const bytes = fs.readFileSync(path.join(dir, 'it_support_rag.sql'));
  ensure((manifest.sourceDatabase === SOURCE || TEST_NAME.test(manifest.sourceDatabase)) && [1,2].includes(manifest.format) && digest(bytes) === manifest.dumpSha256, 'BACKUP_CHECKSUM_FAILED');
  const names = Object.keys(manifest.tables).sort();
  ensure(TABLES.every(t => names.includes(t)) && names.every(t => EXTENDED_TABLES.includes(t)) && JSON.stringify(Object.keys(manifest.schema).sort()) === JSON.stringify(names), 'BACKUP_TABLE_MANIFEST_INVALID');
  const sql = bytes.toString('utf8');
  ensure(sql.includes('-- Dump completed on ') && !/^\s*(USE |CREATE DATABASE|DROP DATABASE)/mi.test(sql), 'BACKUP_DATABASE_DIRECTIVE');
  // Restore must not contain qualified references to the source schema.
  ensure(!new RegExp('`?' + manifest.sourceDatabase + '`?\\s*\\.', 'i').test(sql), 'BACKUP_SOURCE_REFERENCE');
  return { dir, manifest, bytes };
}
async function verifySource(backup) {
  const c = await connect(backup.manifest.sourceDatabase);
  try {
    ensure(JSON.stringify(await snapshot(c)) === JSON.stringify(backup.manifest.tables), 'SOURCE_DATA_CHANGED');
    ensure(sameSchema(await schema(c), backup.manifest.schema), 'SOURCE_SCHEMA_CHANGED');
    return true;
  } finally { await c.end(); }
}
async function backupDatabase(database) {
  ensure(database === SOURCE || TEST_NAME.test(database), 'BACKUP_DATABASE_GUARD');
  const c = await connect(database);
  try {
    await checkBackupStorage(c);
    const tablesBefore = await snapshot(c), ddl = await schema(c);
    const dir = path.join(ROOT, Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'it_support_rag.sql');
    runClient('mysqldump', ['--single-transaction', '--skip-lock-tables', '--routines', '--events', '--triggers',
      '--no-tablespaces', '--set-gtid-purged=OFF', '--hex-blob', '--skip-add-drop-table', '--result-file=' + file, database]);
    const bytes = fs.readFileSync(file);
    ensure(JSON.stringify(await snapshot(c)) === JSON.stringify(tablesBefore), 'SOURCE_CHANGED_DURING_BACKUP');
    ensure(sameSchema(await schema(c), ddl), 'SOURCE_SCHEMA_CHANGED_DURING_BACKUP');
    const manifest = { format: 2, sourceDatabase: database, createdAt: new Date().toISOString(),
      dumpSha256: digest(bytes), tables: tablesBefore, schema: ddl, restoreVerified: false, status: 'AWAITING_RESTORE_VERIFICATION' };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    readBackup(dir); return dir;
  } finally { await c.end(); }
}
async function backupPrimary() { return backupDatabase(SOURCE); }
async function restoreTest(directory) {
  const backup = readBackup(directory);
  const source = await connect(); let name;
  try {
    await checkBackupStorage(source);
    name = 'it_support_rag_ticket_test_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
    ensure(TEST_NAME.test(name), 'TEST_DATABASE_GUARD');
    // No IF NOT EXISTS: an existing database must never be reused or overwritten.
    await source.query('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    runClient('mysql', ['--binary-mode', name], backup.bytes);
    const test = await connect(name);
    try {
      ensure(JSON.stringify(await snapshot(test)) === JSON.stringify(backup.manifest.tables), 'RESTORE_DATA_MISMATCH');
      ensure(sameSchema(await schema(test), backup.manifest.schema), 'RESTORE_SCHEMA_MISMATCH');
    } finally { await test.end(); }
    const verification = { database: name, restoredAt: new Date().toISOString(), dataEqual: true, schemaEqual: true,
      dumpSha256: backup.manifest.dumpSha256, tablesSha256: digest(JSON.stringify(backup.manifest.tables)), schemaSha256: digest(JSON.stringify(backup.manifest.schema)) };
    const receipt = name + '.restore.json';
    fs.writeFileSync(path.join(backup.dir, receipt), JSON.stringify(verification, null, 2), { flag: 'wx' });
    // Keep legacy manifests immutable; their new receipt remains explicit evidence.
    if (backup.manifest.format === 2) {
      backup.manifest = { ...backup.manifest, restoreVerified: true, status: 'RESTORE_VERIFIED', verification: receipt };
      const temp = path.join(backup.dir, 'manifest.' + crypto.randomBytes(6).toString('hex') + '.tmp');
      fs.writeFileSync(temp, JSON.stringify(backup.manifest, null, 2), { flag: 'wx' });
      fs.renameSync(temp, path.join(backup.dir, 'manifest.json'));
    }
    return { name, backup };
  } finally { await source.end(); }
}
function verifiedBackup(directory) {
  const backup = readBackup(directory), m = backup.manifest;
  ensure(m.restoreVerified === true && m.status === 'RESTORE_VERIFIED' && /^it_support_rag_ticket_test_[0-9]+_[a-f0-9]{6}\.restore\.json$/.test(m.verification), 'BACKUP_NOT_RESTORE_VERIFIED');
  const receipt = JSON.parse(fs.readFileSync(path.join(backup.dir, m.verification), 'utf8'));
  ensure(receipt.dataEqual === true && receipt.schemaEqual === true && TEST_NAME.test(receipt.database) && receipt.dumpSha256 === m.dumpSha256 && receipt.tablesSha256 === digest(JSON.stringify(m.tables)) && receipt.schemaSha256 === digest(JSON.stringify(m.schema)), 'BACKUP_VERIFICATION_INVALID');
  return backup;
}
async function assertTest(connection) {
  const [[{ name }]] = await connection.query('SELECT DATABASE() AS name');
  ensure(TEST_NAME.test(name), 'TEST_DATABASE_GUARD'); return name;
}
module.exports = { SOURCE, TABLES, EXTENDED_TABLES, TEST_NAME, digest, normalizeDDL, sameSchema, ensure, connect, config, inventory, schema, snapshot, readBackup, verifiedBackup, verifySource, backupDatabase, backupPrimary, restoreTest, assertTest };

if (require.main === module) {
  (async () => {
    ensure(process.argv.length === 3 && process.argv[2] === '--backup-and-verify', 'USAGE_BACKUP_AND_VERIFY');
    const directory = await backupPrimary();
    const { name } = await restoreTest(directory);
    console.log(JSON.stringify({ backupDirectory: directory, restoredTestDatabase: name, verified: true }));
  })().catch(error => { console.error(JSON.stringify({ failed: true, code: error.code || 'BACKUP_FAILED' })); process.exitCode = 1; });
}
