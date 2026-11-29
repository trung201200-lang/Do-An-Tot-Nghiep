const fs = require('node:fs');
const path = require('node:path');
const { assertTest, ensure, connect } = require('./ticket-stage1-database.cjs');
const migrationFile = path.resolve(__dirname, '../../database/migrations/005_ticket_solutions.sql');

async function verifyTable(connection) {
  const [columns] = await connection.query("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_solutions' ORDER BY ORDINAL_POSITION");
  const expected = [
    ['id', 'int', 'NO'], ['ticket_id', 'int', 'NO'], ['version', 'int unsigned', 'NO'], ['content', 'text', 'NO'],
    ['author_id', 'int', 'YES'], ['authored_at', 'timestamp', 'YES'], ['recorded_at', 'timestamp', 'NO'],
    ['source', "enum('LEGACY_SNAPSHOT','IT_SUBMISSION')", 'NO'],
  ];
  ensure(JSON.stringify(columns.map(c => [c.name, c.type, c.nullable])) === JSON.stringify(expected), 'SOLUTION_SCHEMA_MISMATCH');
  const [indexes] = await connection.query("SELECT INDEX_NAME AS name,NON_UNIQUE AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_solutions' GROUP BY INDEX_NAME,NON_UNIQUE");
  ensure(indexes.some(i => !i.nonUnique && i.cols === 'ticket_id,version'), 'SOLUTION_UNIQUE_MISSING');
  const [keys] = await connection.query("SELECT COLUMN_NAME AS col,REFERENCED_TABLE_NAME AS target,REFERENCED_COLUMN_NAME AS targetCol FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_solutions' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME");
  ensure(JSON.stringify(keys) === JSON.stringify([{ col: 'author_id', target: 'users', targetCol: 'id' }, { col: 'ticket_id', target: 'tickets', targetCol: 'id' }]), 'SOLUTION_FOREIGN_KEYS_MISSING');
  const [checks] = await connection.query("SELECT c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced FROM information_schema.CHECK_CONSTRAINTS c JOIN information_schema.TABLE_CONSTRAINTS t USING (CONSTRAINT_SCHEMA,CONSTRAINT_NAME) WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME='ticket_solutions' AND t.CONSTRAINT_NAME='chk_ticket_solutions_provenance'");
  ensure(checks.length === 1 && checks[0].enforced === 'YES', 'SOLUTION_PROVENANCE_CHECK_MISSING');
  const normalize = text => text.replace(/_utf8mb4/g, '').replace(/\\'/g, "'").replace(/[\s`()]/g, '').toLowerCase();
  ensure(normalize(checks[0].clause) === normalize("(source='LEGACY_SNAPSHOT' AND version=0 AND author_id IS NULL AND authored_at IS NULL) OR (source='IT_SUBMISSION' AND version>0 AND author_id IS NOT NULL AND authored_at IS NOT NULL)"), 'SOLUTION_PROVENANCE_CHECK_MISMATCH');
}
async function migrate(connection) {
  await assertTest(connection); // Phase 1 intentionally cannot migrate the primary DB.
  const statements = fs.readFileSync(migrationFile, 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
  ensure(statements.length === 2, 'MIGRATION_FORMAT_CHANGED');
  await connection.query(statements[0]); // MySQL DDL commits implicitly; table stays on DML failure.
  await verifyTable(connection);
  await connection.beginTransaction();
  try {
    const [result] = await connection.query(statements[1]);
    await connection.commit();
    return { snapshotsInserted: result.affectedRows };
  } catch (error) { await connection.rollback(); throw error; }
}
module.exports = { migrate, verifyTable };
if (require.main === module) {
  (async () => {
    ensure(process.argv.length === 4 && process.argv[2] === '--test-database', 'USAGE_TEST_DATABASE');
    const c = await connect(process.argv[3]);
    try { console.log(JSON.stringify(await migrate(c))); } finally { await c.end(); }
  })().catch(error => { console.error(JSON.stringify({ failed: true, code: error.code || 'MIGRATION_FAILED' })); process.exitCode = 1; });
}
