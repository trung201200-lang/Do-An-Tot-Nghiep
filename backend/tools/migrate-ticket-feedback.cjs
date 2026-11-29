const fs = require('node:fs');
const path = require('node:path');
const { assertTest, ensure, connect } = require('./ticket-stage1-database.cjs');
const { verifyTable } = require('./migrate-ticket-solutions.cjs');
async function migrateFeedback(connection) {
  await assertTest(connection);
  await verifyTable(connection); // 005 is a prerequisite and is never edited here.
  await connection.query(fs.readFileSync(path.resolve(__dirname, '../../database/migrations/006_ticket_feedback.sql'), 'utf8'));
  const [cols] = await connection.query("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_feedback' ORDER BY ORDINAL_POSITION");
  ensure(JSON.stringify(cols.map(c => [c.name, c.type, c.nullable])) === JSON.stringify([
    ['id','int','NO'],['ticket_id','int','NO'],['solution_id','int','NO'],['actor_id','int','NO'],['history_id','int','NO'],
    ['type',"enum('CONFIRM','REWORK')",'NO'],['reason','text','YES'],['request_key','varchar(80)','NO'],['created_at','timestamp','NO'],
  ]), 'FEEDBACK_SCHEMA_MISMATCH');
  const [indexes] = await connection.query("SELECT NON_UNIQUE AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_feedback' GROUP BY INDEX_NAME,NON_UNIQUE");
  for (const cols of ['solution_id', 'actor_id,request_key', 'history_id']) ensure(indexes.some(i => !i.nonUnique && i.cols === cols), 'FEEDBACK_UNIQUE_MISSING');
  const [keys] = await connection.query("SELECT COLUMN_NAME AS col,REFERENCED_TABLE_NAME AS target FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_feedback' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME");
  ensure(JSON.stringify(keys) === JSON.stringify([{col:'actor_id',target:'users'},{col:'history_id',target:'ticket_history'},{col:'solution_id',target:'ticket_solutions'},{col:'ticket_id',target:'tickets'}]), 'FEEDBACK_FOREIGN_KEYS_MISSING');
  const [checks] = await connection.query("SELECT c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced FROM information_schema.CHECK_CONSTRAINTS c JOIN information_schema.TABLE_CONSTRAINTS t USING (CONSTRAINT_SCHEMA,CONSTRAINT_NAME) WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME='ticket_feedback' AND t.CONSTRAINT_NAME='chk_ticket_feedback_reason'");
  const normalize = s => s.replace(/_utf8mb4/g, '').replace(/\\'/g, "'").replace(/[\s`()]/g, '').toLowerCase();
  ensure(checks.length === 1 && checks[0].enforced === 'YES' && normalize(checks[0].clause) === normalize("(type='CONFIRM' AND reason IS NULL) OR (type='REWORK' AND reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason)) BETWEEN 1 AND 4000)"), 'FEEDBACK_REASON_CHECK_MISMATCH');
}
module.exports = { migrateFeedback };
if (require.main === module) {
  (async () => {
    ensure(process.argv.length === 4 && process.argv[2] === '--test-database', 'USAGE_TEST_DATABASE');
    const c = await connect(process.argv[3]);
    try { await migrateFeedback(c); console.log('PASS migration 006'); } finally { await c.end(); }
  })().catch(e => { console.error(JSON.stringify({ failed: true, code: e.code || 'MIGRATION_FAILED' })); process.exitCode = 1; });
}
