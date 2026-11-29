const {test}=require('node:test');
const assert=require('node:assert/strict');
const db=require('../tools/ticket-stage1-database.cjs');
const deploy=require('../tools/ticket-deployment.cjs');
const cli=require('../tools/migrate-ticket-main.cjs');
const release=require('../tools/ticket-release.cjs');
test('CLI requires exact main name and defaults to read only',()=>{
  assert.throws(()=>cli.parse([]),{code:'EXPLICIT_MAIN_DATABASE_REQUIRED'});
  assert.throws(()=>cli.parse(['--database','another_database']),{code:'EXPLICIT_MAIN_DATABASE_REQUIRED'});
  assert.equal(cli.parse(['--database','it_support_rag']).execute,false);
});
test('Readiness check cannot accidentally enable deployment',()=>{
  const r=cli.parse(['--database','it_support_rag','--require-ready']);assert.equal(r.execute,false);assert.equal(r.requireReady,true);
  assert.throws(()=>cli.parse(['--database','it_support_rag','--require-ready','--execute']),{code:'INVALID_OPTION'});
  assert.throws(()=>cli.parse(['--database','it_support_rag','--force']),{code:'UNKNOWN_OPTION'});
});
test('Test guard cannot authorize main, before any SQL',async()=>{
  const c={query(){assert.fail('SQL before target guard');}};
  await assert.rejects(deploy.run(c,{database:'it_support_rag',mode:'test',execute:true}),{code:'DEPLOY_TARGET_GUARD'});
});
test('Contract checks original migration checksums without executing SQL',()=>{
  assert.deepEqual(Object.keys(deploy.contract().migrations),['005','006','007']);
});
test('DDL equivalence keeps counters, constraints and actual charset differences',()=>{
  const a='CREATE TABLE t (\n  `text` text COLLATE utf8mb4_unicode_ci\n) ENGINE=InnoDB AUTO_INCREMENT=89';
  assert.ok(db.sameSchema({t:a},{t:a.replace('text COLLATE','text CHARACTER SET utf8mb4 COLLATE')}));
  assert.ok(!db.sameSchema({t:a},{t:a.replace('89','88')}));
  assert.ok(!db.sameSchema({t:a},{t:a.replace('utf8mb4_unicode_ci','utf8mb4_bin')}));
  assert.ok(!db.sameSchema({t:a},{t:a+' CHECK (1)'}));
});
test('Error reporting only uses known safe codes',()=>{
  assert.deepEqual(deploy.safeError({code:'ER_LOCK_WAIT_TIMEOUT',message:'private',sql:'private'}),{code:'ER_LOCK_WAIT_TIMEOUT'});
  assert.deepEqual(deploy.safeError({code:'SECRET_TOKEN_VALUE',stack:'private'}),{code:'DEPLOYMENT_FAILED'});
});
test('Release inventory includes untracked workflow modules and excludes private artifacts',()=>{
  const files=release.collect();assert.ok(files.includes('backend/src/models/ticketFeedbackModel.js'));
  assert.ok(files.includes('database/migrations/007_ticket_operations.sql'));assert.ok(files.includes('frontend/dist/index.html'));
  assert.equal(files.some(f=>/(^|\/)(\.env|node_modules|\.cache)(\/|$)|tk nv\.sql|demo-password-maintenance/.test(f)),false);
});
