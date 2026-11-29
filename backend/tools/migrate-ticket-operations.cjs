const fs = require('node:fs');
const path = require('node:path');
const { assertTest, ensure, connect } = require('./ticket-stage1-database.cjs');
async function migrateOperations(c) {
  await assertTest(c);
  const [type] = await c.query("SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_feedback' AND COLUMN_NAME='type'");
  ensure(type.length === 1 && ["enum('CONFIRM','REWORK')", "enum('CONFIRM','REWORK','ADMIN_REWORK')"].includes(type[0].type), 'STAGE2_REQUIRED');
  const sql = fs.readFileSync(path.resolve(__dirname,'../../database/migrations/007_ticket_operations.sql'),'utf8');
  const statements = sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  ensure(statements.length===3,'MIGRATION_FORMAT_CHANGED');
  for(const statement of statements) await c.query(statement);
  const [indexes] = await c.query("SELECT TABLE_NAME AS tbl,NON_UNIQUE AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('ticket_assignments','ticket_notifications') GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE");
  for(const [tbl,cols] of [['ticket_assignments','actor_id,request_key'],['ticket_assignments','history_id'],['ticket_notifications','feedback_id,recipient_id'],['ticket_notifications','assignment_id,recipient_id']]) ensure(indexes.some(i=>i.tbl===tbl&&!i.nonUnique&&i.cols===cols),'OPERATIONS_UNIQUE_MISSING');
  const [checks] = await c.query("SELECT CONSTRAINT_NAME AS name,ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('chk_ticket_feedback_reason','chk_notification_source')");
  ensure(checks.length===2&&checks.every(x=>x.enforced==='YES'),'OPERATIONS_CHECK_MISSING');
}
module.exports={migrateOperations};
if(require.main===module)(async()=>{
  ensure(process.argv.length===4&&process.argv[2]==='--test-database','USAGE_TEST_DATABASE');
  const c=await connect(process.argv[3]);try{await migrateOperations(c);console.log('PASS migration 007');}finally{await c.end();}
})().catch(e=>{console.error(JSON.stringify({failed:true,code:e.code||'MIGRATION_FAILED'}));process.exitCode=1;});
