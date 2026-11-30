// Actual mysqldump/mysql and isolated MySQL. Never executes main migrations.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const db=require('../tools/ticket-stage1-database.cjs');
const deploy=require('../tools/ticket-deployment.cjs');
const cli=require('../tools/migrate-ticket-main.cjs');
const root=path.resolve(__dirname,'../.cache/ticket-stage4b11');
const checks=[],databases=[];let current='setup',mainBefore,primary;
async function check(label,work){current=label;const start=Date.now();await work();checks.push({name:label,pass:true,elapsedMs:Date.now()-start});console.log('PASS '+label);}
async function restored(directory){const r=await db.restoreTest(directory);databases.push(r.name);return r.name;}
async function withDB(name,work){const c=await db.connect(name);try{await db.assertTest(c);return await work(c);}finally{await c.end();}}
const run=c=>deploy.run(c,{database:c.config.database,mode:'test',execute:true});
async function main(){
  db.ensure(process.argv.length===5&&process.argv[2]==='--run-isolated'&&process.argv[3]==='--seed-backup','USAGE_ISOLATED_SEED_BACKUP');
  fs.mkdirSync(root,{recursive:true});primary=await db.connect();mainBefore={data:await db.snapshot(primary),schema:await db.schema(primary)};
  db.ensure((await deploy.capacity(primary)).locations.every(v=>v.freeBytes>=512*2**20),'INSUFFICIENT_TEST_STORAGE');
  let source4,backup4,target8,backup8;
  await check('Read-only main dry-run detects missing migrations and storage gate',async()=>{
    const guarded=new Proxy(primary,{get(o,k){if(k==='query'||k==='execute')return async(sql,...args)=>{assert.match(sql,/^(SELECT|SHOW) /);return o[k](sql,...args);};return typeof o[k]==='function'?o[k].bind(o):o[k];}});
    const r=await deploy.run(guarded,{database:db.SOURCE,mode:'main'});assert.equal(r.dryRun,true);assert.ok(r.steps.includes('005-create'));
  });
  await check('Wrong target and test-to-main execution rejected before statements',async()=>{
    const fake={query(){throw Error('Unexpected SQL');}};
    await assert.rejects(deploy.run(fake,{database:db.SOURCE,mode:'test',execute:true}),{code:'DEPLOY_TARGET_GUARD'});
    assert.throws(()=>cli.parse([]),{code:'EXPLICIT_MAIN_DATABASE_REQUIRED'});
    assert.equal(cli.parse(['--database',db.SOURCE]).execute,false);
    assert.throws(()=>cli.parse(['--database',db.SOURCE,'--force']),{code:'UNKNOWN_OPTION'});
  });
  await check('Legacy backup restores with full DDL and live counters',async()=>{source4=await restored(process.argv[4]);});
  await check('4-table dump is pending, not falsely declared recoverable',async()=>{
    backup4=await db.backupDatabase(source4);assert.equal(db.readBackup(backup4).manifest.restoreVerified,false);
    assert.throws(()=>db.verifiedBackup(backup4),{code:'BACKUP_NOT_RESTORE_VERIFIED'});
  });
  await check('4-table restore verifies data, full schema and receipt checksums',async()=>{
    target8=await restored(backup4);assert.equal(Object.keys(db.verifiedBackup(backup4).manifest.tables).length,4);
  });
  await check('AUTO_INCREMENT gaps preserved using SHOW CREATE, not cached statistics',async()=>{
    await withDB(target8,async c=>{
      const ddl=await db.schema(c),expected=db.readBackup(backup4).manifest.schema;
      assert.equal(db.sameSchema(ddl,expected),true);
      for(const t of db.TABLES){const [[row]]=await c.query('SELECT MAX(id) AS maxId FROM '+t);const next=Number((ddl[t].match(/AUTO_INCREMENT=(\d+)/)||[])[1]);assert.ok(next>Number(row.maxId));}
      assert.equal(db.sameSchema(ddl,{...ddl,users:ddl.users.replace(/AUTO_INCREMENT=\d+/,'AUTO_INCREMENT=999999')}),false);
    });
  });
  await check('005 -> 006 -> 007 full migration and exact legacy snapshots',async()=>{
    await withDB(target8,async c=>{const before=await db.snapshot(c);const r=await run(c);assert.equal(r.complete,true);
      const [[row]]=await c.query("SELECT COUNT(*) AS n FROM tickets t JOIN ticket_solutions s ON s.ticket_id=t.id WHERE s.version=0 AND s.source='LEGACY_SNAPSHOT' AND s.content=t.solution AND s.author_id IS NULL AND s.authored_at IS NULL");
      const [[legacy]]=await c.query('SELECT COUNT(*) AS n FROM tickets WHERE solution IS NOT NULL AND OCTET_LENGTH(solution)>0');assert.equal(row.n,legacy.n);
      const after=await db.snapshot(c);for(const t of db.TABLES)assert.deepEqual(before[t],after[t]);
    });
  });
  await check('Complete rerun skips 006 and all DDL/backfill',async()=>{
    await withDB(target8,async c=>{const before=await db.snapshot(c);assert.deepEqual((await run(c)).steps,[]);assert.deepEqual(await db.snapshot(c),before);});
  });
  await check('Populate all 8 isolated tables for meaningful backup verification',async()=>{
    await withDB(target8,async c=>{
      const [[owner]]=await c.query("SELECT id FROM users WHERE role='EMPLOYEE' LIMIT 1"),[[it]]=await c.query("SELECT id FROM users WHERE role='IT' LIMIT 1"),[[admin]]=await c.query("SELECT id FROM users WHERE role='ADMIN' LIMIT 1");
      const [t]=await c.execute('INSERT INTO tickets (code,title,description,status,priority,created_by,assigned_to,solution) VALUES (?,?,?,?,?,?,?,?)',['BACKUP-'+crypto.randomBytes(4).toString('hex'),'Isolated backup fixture','Isolated data only','IN_PROGRESS','LOW',owner.id,it.id,'Isolated solution']);
      const [s]=await c.execute("INSERT INTO ticket_solutions (ticket_id,version,content,author_id,authored_at,source) VALUES (?,1,?,?,CURRENT_TIMESTAMP,'IT_SUBMISSION')",[t.insertId,'Isolated solution',it.id]);
      const [h]=await c.execute("INSERT INTO ticket_history (ticket_id,actor_id,old_status,new_status,note) VALUES (?,?,'RESOLVED','IN_PROGRESS',?)",[t.insertId,owner.id,'Isolated feedback']);
      const [f]=await c.execute("INSERT INTO ticket_feedback (ticket_id,solution_id,actor_id,history_id,type,reason,request_key) VALUES (?,?,?,?,'REWORK',?,?)",[t.insertId,s.insertId,owner.id,h.insertId,'Isolated reason',crypto.randomUUID()]);
      const [h2]=await c.execute("INSERT INTO ticket_history (ticket_id,actor_id,old_status,new_status,note) VALUES (?,?,'IN_PROGRESS','IN_PROGRESS',?)",[t.insertId,admin.id,'Isolated assignment']);
      const [a]=await c.execute('INSERT INTO ticket_assignments (ticket_id,actor_id,from_assignee_id,to_assignee_id,history_id,request_key) VALUES (?,?,NULL,?,?,?)',[t.insertId,admin.id,it.id,h2.insertId,crypto.randomUUID()]);
      await c.execute("INSERT INTO ticket_notifications (recipient_id,ticket_id,feedback_id,type) VALUES (?,?,?,'EMPLOYEE_REWORK')",[it.id,t.insertId,f.insertId]);
      await c.execute("INSERT INTO ticket_notifications (recipient_id,ticket_id,assignment_id,type) VALUES (?,?,?,'ASSIGNMENT')",[it.id,t.insertId,a.insertId]);
      assert.ok(Object.values(await db.snapshot(c)).every(t=>t.count>0));
    });
  });
  await check('8-table backup accepted; pending until verified restore',async()=>{backup8=await db.backupDatabase(target8);assert.equal(Object.keys(db.readBackup(backup8).manifest.tables).length,8);assert.throws(()=>db.verifiedBackup(backup8));});
  await check('8-table restore preserves every row, CHECK, FK, unique index and counter',async()=>{
    const name=await restored(backup8);db.verifiedBackup(backup8);
    await withDB(name,async c=>{assert.equal((await deploy.inspect(c)).complete,true);const m=db.readBackup(backup8).manifest;assert.deepEqual(await db.snapshot(c),m.tables);assert.ok(db.sameSchema(await db.schema(c),m.schema));});
  });
  await check('Interrupted 005 resumes; failed backfill transaction rolls back',async()=>{
    const name=await restored(backup4);
    await withDB(name,async c=>{
      await assert.rejects(deploy.run(c,{database:name,mode:'test',execute:true,afterStep(step){if(step==='005-create')throw Object.assign(Error(),{code:'SIMULATED_INTERRUPTION'});}}),{code:'SIMULATED_INTERRUPTION'});
      assert.equal((await deploy.inspect(c)).steps[0],'005-snapshot');
      let inserted=false;
      const proxy=new Proxy(c,{get(o,k){if(k==='query')return async(...args)=>{if(inserted&&String(args[0]).startsWith('SELECT COUNT(*) AS n FROM tickets'))throw Object.assign(Error(),{code:'SIMULATED_BACKFILL_FAILURE'});const r=await o.query(...args);if(String(args[0]).startsWith('INSERT INTO ticket_solutions'))inserted=true;return r;};return typeof o[k]==='function'?o[k].bind(o):o[k];}});
      await assert.rejects(deploy.run(proxy,{database:name,mode:'test',execute:true}),{code:'SIMULATED_BACKFILL_FAILURE'});
      assert.equal((await c.query('SELECT COUNT(*) AS n FROM ticket_solutions'))[0][0].n,0);
      assert.equal((await run(c)).complete,true);
    });
  });
  await check('Interrupted 007 resumes without rerunning 006 or enum ALTER',async()=>{
    const name=await restored(backup4);await withDB(name,async c=>{
      await assert.rejects(deploy.run(c,{database:name,mode:'test',execute:true,afterStep(step){if(step==='007-feedback')throw Object.assign(Error(),{code:'SIMULATED_INTERRUPTION'});}}),{code:'SIMULATED_INTERRUPTION'});
      assert.deepEqual((await deploy.inspect(c)).steps,['007-assignments','007-notifications']);
      assert.deepEqual((await run(c)).steps.map(s=>s.step),['007-assignments','007-notifications']);
    });
  });
  await check('Real metadata lock times out; safe continuation after blocker releases',async()=>{
    const name=await restored(backup4);await withDB(name,async c=>{
      await assert.rejects(deploy.run(c,{database:name,mode:'test',execute:true,afterStep(step){if(step==='006-create')throw Object.assign(Error(),{code:'SIMULATED_INTERRUPTION'});}}),{code:'SIMULATED_INTERRUPTION'});
      const blocker=await db.connect(name);try{await db.assertTest(blocker);await blocker.beginTransaction();await blocker.query('SELECT id FROM ticket_feedback LIMIT 1');const start=Date.now();
        await assert.rejects(deploy.run(c,{database:name,mode:'test',execute:true,lockTimeoutSeconds:1}),{code:'ER_LOCK_WAIT_TIMEOUT'});assert.ok(Date.now()-start>=900);assert.equal((await deploy.inspect(c)).feedbackSchema,'006');
      }finally{await blocker.rollback();await blocker.end();}
      assert.equal((await run(c)).complete,true);
    });
  });
  await check('Unexpected schema stops before any additional migration write',async()=>{
    const name=await restored(backup8);await withDB(name,async c=>{
      await c.query('ALTER TABLE ticket_notifications DROP CHECK chk_notification_source');
      const before=await db.snapshot(c),ddl=await db.schema(c);
      await assert.rejects(run(c),{code:'OPERATIONS_SCHEMA_MISMATCH'});assert.deepEqual(await db.snapshot(c),before);assert.deepEqual(await db.schema(c),ddl);
    });
  });
  await check('Backup checksum and verification receipt tampering rejected',async()=>{
    const b=db.readBackup(backup8),copy=path.join(path.dirname(backup8),'tamper_'+Date.now());fs.mkdirSync(copy);
    fs.copyFileSync(path.join(backup8,'it_support_rag.sql'),path.join(copy,'it_support_rag.sql'));
    fs.writeFileSync(path.join(copy,'manifest.json'),JSON.stringify({...b.manifest,restoreVerified:false}));assert.throws(()=>db.verifiedBackup(copy),{code:'BACKUP_NOT_RESTORE_VERIFIED'});
    fs.appendFileSync(path.join(copy,'it_support_rag.sql'),'\n-- intentionally damaged test copy\n');assert.throws(()=>db.readBackup(copy),{code:'BACKUP_CHECKSUM_FAILED'});
  });
  await check('Restore schema mismatch never marks a backup verified',async()=>{
    const b=db.readBackup(backup8),copy=path.join(path.dirname(backup8),'bad_schema_'+Date.now());fs.mkdirSync(copy);
    fs.copyFileSync(path.join(backup8,'it_support_rag.sql'),path.join(copy,'it_support_rag.sql'));
    const manifest={...b.manifest,restoreVerified:false,status:'AWAITING_RESTORE_VERIFICATION',schema:{...b.manifest.schema,ticket_notifications:b.manifest.schema.ticket_notifications.replace('`read_at` timestamp','`read_at` datetime')}};
    fs.writeFileSync(path.join(copy,'manifest.json'),JSON.stringify(manifest));
    await assert.rejects(db.restoreTest(copy),{code:'RESTORE_SCHEMA_MISMATCH'});
    assert.equal(db.readBackup(copy).manifest.restoreVerified,false);
  });
  await check('Safe error reporting cannot echo SQL, password or token text',async()=>{
    const marker=crypto.randomBytes(20).toString('hex');const out=deploy.safeError({code:marker,message:marker,sql:marker,stack:marker});assert.deepEqual(out,{code:'DEPLOYMENT_FAILED'});assert.ok(!JSON.stringify(out).includes(marker));
    assert.deepEqual(deploy.safeError({code:'PRIVATE_SECRET_VALUE',message:marker}),{code:'DEPLOYMENT_FAILED'});
  });
  await check('Primary data/schema unchanged including Ticket 149 and its history',async()=>{
    assert.deepEqual(await db.snapshot(primary),mainBefore.data);assert.deepEqual(await db.schema(primary),mainBefore.schema);
    const [[t]]=await primary.query("SELECT status,priority,solution='sai' AS solutionPreserved FROM tickets WHERE code='TKT-000149'");assert.equal(t.solutionPreserved,1);assert.equal(t.status,'IN_PROGRESS');
  });
  return {backup4,backup8};
}
main().then(extra=>{fs.writeFileSync(path.join(root,'results.json'),JSON.stringify({complete:true,checks,databases,...extra},null,2));console.log(JSON.stringify({passed:checks.length,failed:0,...extra}));})
.catch(e=>{fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,'results.json'),JSON.stringify({complete:false,step:current,error:deploy.safeError(e),checks,databases},null,2));console.error(JSON.stringify({step:current,error:deploy.safeError(e)}));process.exitCode=1;})
.finally(async()=>{if(primary)await primary.end();});
