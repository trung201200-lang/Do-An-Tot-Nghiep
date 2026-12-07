// Synthetic TEST data only. Real bcrypt and real loopback HTTP auth, no MySQL or .env.
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),Module=require('node:module');
const bcrypt=require('bcrypt'),lab=require('../tools/rag-evidence-lab.cjs');
const DATABASE='it_support_rag_ticket_test_1796197860337_cda6b9';
const nextSecret=crypto.randomBytes(24).toString('hex'),oldHash=bcrypt.hashSync(crypto.randomBytes(24).toString('hex'),4);
function itAMock(options={}) {
 const current=crypto.randomBytes(18).toString('hex'),next=crypto.randomBytes(18).toString('hex');
 let rows=[{id:1,email:'employee@evidence.invalid',password:'OTHER_SYNTHETIC_FIELD'},
  {id:3,email:'it-a@evidence.invalid',role:'IT',status:'ACTIVE',name:'IT TEST A',updated_at:'fixed',password:bcrypt.hashSync(current,4)}];
 if(options.role)rows[1].role=options.role;if(options.status)rows[1].status=options.status;
 let backup;const initial=structuredClone(rows),counts={updates:0,commits:0,rollbacks:0};
 const c={async query(sql){
  if(sql.startsWith('SELECT DATABASE'))return [[{db:options.wrongDb?'it_support_rag':DATABASE,account:'helpdesk_lp_1b783013455f@127.0.0.1'}]];
  const table=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);assert.ok(table);
  return [structuredClone(table[1]==='users'?rows:[{id:5,content:'preserved fixture'}])];
 },async execute(sql,args){
  if(sql.startsWith('SELECT * FROM users')){assert.deepEqual(args,[3,'it-a@evidence.invalid']);return [[structuredClone(rows[1])]];}
  assert.equal(sql,"UPDATE users SET password = ?, updated_at = updated_at WHERE id = ? AND email = ? AND role = 'IT' AND status = 'ACTIVE'");
  assert.deepEqual(args.slice(1),[3,'it-a@evidence.invalid']);assert.ok(backup);counts.updates++;rows[1].password=args[0];
  if(options.drift)rows[0].password='UNEXPECTED_CHANGE';return [{affectedRows:options.affected??1}];
 },async beginTransaction(){backup=structuredClone(rows);},async commit(){counts.commits++;if(options.ambiguous)throw Error('SIMULATED_COMMIT_FAILURE');},async rollback(){counts.rollbacks++;rows=structuredClone(backup);}};
 return {c,current,next,initial,counts,get rows(){return rows;}};
}
async function repairItA(m,overrides={}) {
 const state={},calls=[];let error;
 try{await lab.repairTestItA({connection:m.c,user:'helpdesk_lp_1b783013455f',currentSecret:'incorrect-candidate',state,
  readNew:async()=>m.next,confirm:async()=>true,schema:async()=>({ddl:'unchanged'}),freshConnection:async()=>m.c,
  httpLogin:async(c,candidate,phase)=>{calls.push(phase);return await bcrypt.compare(candidate,m.rows[1].password)?200:401;},...overrides});}catch(e){error=e;}
 return {state,calls,error};
}
test('IT A repair: valid current login is read-only and never requests a new password',async()=>{
 const m=itAMock(),r=await repairItA(m,{currentSecret:m.current,readNew:async()=>assert.fail('NEW_PASSWORD_MUST_NOT_BE_REQUESTED')});
 assert.equal(r.error,undefined);assert.equal(r.state.action,'NO_RESET_NEEDED');assert.equal(r.state.loginVerified,true);assert.equal(m.counts.updates,0);assert.equal(m.counts.commits,0);assert.deepEqual(m.rows,m.initial);
});
test('IT A repair: invalid candidate updates only ID 3 with bcrypt12 and verifies twice',async()=>{
 const m=itAMock(),r=await repairItA(m);assert.equal(r.error,undefined);assert.equal(r.state.transaction,'COMMITTED');assert.equal(r.state.httpAfterCommit,200);assert.equal(r.state.otherAccountsAndBusinessDataUnchanged,true);
 assert.equal(bcrypt.getRounds(m.rows[1].password),12);assert.equal(m.rows[1].updated_at,'fixed');assert.deepEqual(m.rows[0],m.initial[0]);assert.equal(m.counts.updates,1);assert.deepEqual(r.calls,['CURRENT_CANDIDATE','BEFORE_COMMIT','AFTER_COMMIT_NEW_TCP']);
});
test('IT A repair: wrong database, role, inactive or root refuses before UPDATE',async()=>{
 for(const options of [{wrongDb:true},{role:'ADMIN'},{status:'INACTIVE'},{}]){const m=itAMock(options),r=await repairItA(m,Object.keys(options).length?{}:{user:'root'});assert.ok(r.error);assert.equal(m.counts.updates,0);}
});
test('IT A repair: HTTP 429 or backend failure never authorizes reset',async()=>{
 for(const status of [429,500,503]){const m=itAMock(),r=await repairItA(m,{httpLogin:async()=>status});assert.equal(r.error.safeCode,'HTTP_AUTH_FAILURE');assert.equal(m.counts.updates,0);}
});
test('IT A repair: cancellation and reused new credential prevent UPDATE',async()=>{
 for(const override of ['cancel','reuse']){const m=itAMock(),r=await repairItA(m,override==='cancel'?{confirm:async()=>false}:{readNew:async()=>m.current});assert.ok(r.error);assert.equal(m.counts.updates,0);assert.equal(m.counts.commits,0);}
});
test('IT A repair: UPDATE count or unrelated drift rolls back all changes',async()=>{
 for(const options of [{affected:0},{drift:true}]){const m=itAMock(options),r=await repairItA(m);assert.ok(r.error);assert.equal(r.state.transaction,'ROLLED_BACK');assert.deepEqual(m.rows,m.initial);assert.equal(m.counts.commits,0);}
});
test('IT A repair: precommit HTTP rejection rolls back',async()=>{
 const m=itAMock(),r=await repairItA(m,{httpLogin:async(c,p,phase)=>phase==='CURRENT_CANDIDATE'?401:500});assert.equal(r.state.transaction,'ROLLED_BACK');assert.deepEqual(m.rows,m.initial);assert.equal(m.counts.commits,0);
});
test('IT A repair: failure after commit or uncertain commit never retries UPDATE',async()=>{
 const m=itAMock(),r=await repairItA(m,{httpLogin:async(c,p,phase)=>phase==='CURRENT_CANDIDATE'?401:phase==='BEFORE_COMMIT'?200:500});
 assert.equal(r.state.transaction,'COMMITTED');assert.equal(r.error.safeCode,'POST_COMMIT_LOGIN_NOT_VERIFIED');assert.equal(m.counts.updates,1);assert.equal(m.counts.rollbacks,0);
 const n=itAMock({ambiguous:true}),s=await repairItA(n);assert.equal(s.state.transaction,'COMMIT_UNCONFIRMED');assert.equal(n.counts.updates,1);assert.equal(n.counts.rollbacks,0);
});
test('IT A repair: complete hidden-prompt entry with real bcrypt JWT HTTP and mock SQL',{timeout:20000},async()=>{
 const m=itAMock(),x=require('../tools/rag-evidence.cjs'),deployment=require('../tools/ticket-deployment.cjs');
 const dbSecret=crypto.randomBytes(24).toString('hex'),saved=[],printed=[],cacheBefore=new Map(Object.entries(require.cache));
 const original={query:m.c.query,execute:m.c.execute,load:Module._load,read:fs.readFileSync,write:fs.writeFileSync,prompt:x.prompt,save:x.save,inspect:deployment.inspect,log:console.log,exit:process.exitCode};
 let connections=0;
 m.c.query=async sql=>{
  if(sql==='SHOW GRANTS FOR CURRENT_USER')return [ticket.TABLES.map(table=>({grant:`GRANT ${['users','tickets','knowledge_articles','ticket_notifications'].includes(table)?'SELECT, INSERT, UPDATE':'SELECT, INSERT'} ON \`${DATABASE}\`.\`${table}\` TO 'fixture'@'localhost'`}))];
  if(sql.startsWith('SHOW CREATE TABLE'))return [[{'Create Table':'SYNTHETIC_UNCHANGED_DDL'}]];
  return original.query(sql);
 };
 m.c.execute=async(sql,args)=>{
  if(sql==='SELECT id, name, email, password, role, status FROM users WHERE email = ? LIMIT 1')return [structuredClone(m.rows.filter(r=>r.email===args[0]))];
  if(sql==='SELECT id, name, email, role, status FROM users WHERE id = ? LIMIT 1')return [m.rows.filter(r=>r.id===args[0]).map(({password,...row})=>row)];
  return original.execute(sql,args);
 };m.c.end=async()=>{};
 try {
  fs.readFileSync=function(file,...args){assert.ok(!/[\\/]\.env$/i.test(String(file)),'ENV_READ_FORBIDDEN');return original.read.call(this,file,...args);};
  fs.writeFileSync=(file,data)=>{assert.match(String(file),/[\\/]backend[\\/]\.cache[\\/]rag-evidence[\\/]/);saved.push(JSON.parse(data));};
  x.save=out=>{saved.push(structuredClone(out));return 'backend/.cache/rag-evidence/'+out.runId+'.json';};
  x.prompt=async(label,hidden)=>{
   if(label==='MySQL TEST user: ')return 'helpdesk_lp_1b783013455f';
   if(label.includes('CHECK IT A'))return 'CHECK IT A TEST ID 3';
   if(label.includes('RESET IT A'))return 'RESET IT A TEST ID 3';
   assert.equal(hidden,true);
   if(label.startsWith('MySQL TEST password'))return dbSecret;
   if(label.startsWith('CURRENT website'))return 'incorrect-candidate';
   assert.match(label,/NEW IT A/);return m.next;
  };
  Module._load=function(name,...args){if(name==='mysql2/promise')return {createConnection:async options=>{assert.equal(options.database,DATABASE);assert.equal(options.user,'helpdesk_lp_1b783013455f');assert.equal(options.password,dbSecret);connections++;return m.c;}};return original.load.call(this,name,...args);};
  deployment.inspect=async()=>({complete:true});console.log=line=>printed.push(String(line));
  await lab.runRepairTestItA();
  const out=saved.at(-1);assert.equal(out.status,'COMPLETE',out.safeCode);assert.equal(out.loginVerified,true);assert.equal(out.httpAfterCommit,200);assert.equal(out.transaction,'COMMITTED');
  assert.equal(out.otherAccountsAndBusinessDataUnchanged,true);assert.equal(out.schemaUnchanged,true);assert.equal(out.reservationUnchanged,true);assert.equal(connections,2);assert.equal(m.counts.updates,1);
  assert.deepEqual(out.checks.filter(r=>r.path==='/api/auth/login').map(r=>r.status),[401,200,200]);
  const output=JSON.stringify({saved,printed});for(const secret of [dbSecret,m.next,m.current,...m.rows.map(r=>r.password)])assert.equal(output.includes(secret),false);
  assert.equal(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(output),false);
 }finally{
  Object.assign(fs,{readFileSync:original.read,writeFileSync:original.write});Module._load=original.load;x.prompt=original.prompt;x.save=original.save;deployment.inspect=original.inspect;console.log=original.log;process.exitCode=original.exit;
  for(const key of Object.keys(require.cache))if(!cacheBefore.has(key))delete require.cache[key];for(const [key,value]of cacheBefore)require.cache[key]=value;
 }
});
function mock({wrongDatabase=false,role='ADMIN',status='ACTIVE',affected=1,failCommit=false,drift=false}={}) {
 const initial={id:5,email:'admin@evidence.invalid',name:'TEST ADMIN',role,status,password:oldHash,created_at:'fixed',updated_at:'fixed'};
 const other={id:4,email:'other@evidence.invalid',name:'Other TEST',role:'IT',status:'ACTIVE',password:'SYNTHETIC_OTHER_FIELD',created_at:'fixed',updated_at:'fixed'};
 let row={...initial},backup,transaction=false;const state={updates:0,commits:0,rollbacks:0,connections:0};
 const c={async query(sql){
  if(sql.startsWith('SELECT DATABASE'))return [[{db:wrongDatabase?'it_support_rag':DATABASE,account:'synthetic_test@127.0.0.1'}]];
  const m=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);assert.ok(m);return [m[1]==='users'?[{...other}, {...row}]:[]];
 },async execute(sql,args){
  if(sql.startsWith('SELECT * FROM users')){assert.deepEqual(args,[5,'admin@evidence.invalid']);return [[{...row}]];}
  if(sql.startsWith('UPDATE users')){assert.equal(transaction,true);assert.match(sql,/SET password = \?, updated_at = updated_at WHERE id = \? AND email = \? AND role = 'ADMIN' AND status = 'ACTIVE'$/);assert.deepEqual(args.slice(1),[5,'admin@evidence.invalid']);row.password=args[0];state.updates++;if(drift)row.name='unexpected';return [{affectedRows:affected}];}
  if(sql.includes('FROM users WHERE email'))return [[{...row}]];
  if(sql.includes('FROM users WHERE id')){const {password:_,...safe}=row;return [[safe]];}
  assert.fail('Unexpected SQL');
 },async beginTransaction(){backup={...row};transaction=true;},async commit(){state.commits++;if(failCommit)throw Error('SYNTHETIC_COMMIT_ERROR');transaction=false;},async rollback(){state.rollbacks++;row={...backup};transaction=false;},async end(){}};
 return {c,state,getRow:()=>row};
}
async function reset(m,overrides={}){const state={};let httpCalls=0;await lab.resetTestAdmin({connection:m.c,nextSecret,state,confirm:async()=>true,verifyHttp:async(c,p)=>{assert.equal(c,m.c);assert.equal(await bcrypt.compare(p,m.getRow().password),true);httpCalls++;},freshConnection:async()=>m.c,...overrides});return {state,httpCalls};}
test('Exact TEST target, ADMIN role and ACTIVE are required before any update',async()=>{
 for(const options of [{wrongDatabase:true},{role:'IT'},{status:'INACTIVE'}]){const m=mock(options);await assert.rejects(reset(m));assert.equal(m.state.updates,0);assert.equal(m.state.commits,0);}
});
test('Cancellation makes no UPDATE and creates no transaction',async()=>{const m=mock();await assert.rejects(reset(m,{confirm:async()=>false}),{safeCode:'CANCELLED_BEFORE_UPDATE'});assert.equal(m.state.updates,0);assert.equal(m.state.commits,0);assert.equal(m.state.rollbacks,0);});
test('Cost 12, only target field changes, and verification occurs before and after commit',async()=>{const m=mock(),r=await reset(m);assert.equal(bcrypt.getRounds(m.getRow().password),12);assert.equal(m.getRow().updated_at,'fixed');assert.equal(m.state.updates,1);assert.equal(m.state.commits,1);assert.equal(r.httpCalls,2);assert.equal(r.state.transaction,'COMMITTED');assert.equal(r.state.otherAccountsAndBusinessDataUnchanged,true);});
test('Affected-row mismatch, preservation mismatch and HTTP failure roll back',async()=>{
 for(const options of [{affected:0},{drift:true},{}]){const m=mock(options),state={};await assert.rejects(reset(m,{state,...(!options.affected&&!options.drift?{verifyHttp:async()=>{throw Error('HTTP_FAILURE');}}:{})}));assert.equal(state.transaction,'ROLLED_BACK');assert.equal(m.getRow().password,oldHash);assert.equal(m.state.commits,0);}
});
test('Ambiguous COMMIT and failure after COMMIT are never reported as rollback or success',async()=>{
 const ambiguous=mock({failCommit:true}),state={};await assert.rejects(reset(ambiguous,{state}));assert.equal(state.transaction,'COMMIT_UNCONFIRMED');assert.equal(ambiguous.state.rollbacks,0);
 const m=mock(),after={};await assert.rejects(reset(m,{state:after,freshConnection:async()=>{throw Error('NEW_CONNECTION_FAILED');}}));assert.equal(after.transaction,'COMMITTED');assert.equal(m.state.rollbacks,0);
});
test('Full reset command uses actual auth routes and hidden prompts, logs no credential or hash',async()=>{
 const cacheBefore=new Map(Object.entries(require.cache));
 const m=mock(),x=require('../tools/rag-evidence.cjs'),saved=[],logs=[];
 const original={read:fs.readFileSync,write:fs.writeFileSync,append:fs.appendFileSync,load:Module._load,log:console.log,prompt:x.prompt,save:x.save};
 const dbSecret=crypto.randomBytes(24).toString('hex');
 try{
  fs.readFileSync=function(file,...args){assert.ok(!/[\\/]\.env$/.test(String(file)));return original.read.call(this,file,...args);};
  fs.writeFileSync=(file)=>assert.ok(String(file).endsWith('.progress.jsonl'));
  fs.appendFileSync=(file,data)=>{assert.ok(String(file).endsWith('.progress.jsonl'));logs.push(data);};
  Module._load=function(id,...args){if(id==='mysql2/promise')return {createConnection:async options=>{assert.equal(options.database,DATABASE);assert.equal(options.host,'127.0.0.1');assert.equal(options.user,'synthetic_test');assert.equal(options.password,dbSecret);m.state.connections++;return m.c;}};return original.load.call(this,id,...args);};
  console.log=line=>logs.push(String(line));
  x.prompt=async label=>label.startsWith('MySQL TEST user')?'synthetic_test':label.startsWith('MySQL TEST password')?dbSecret:label.includes('RESET ADMIN TEST ID 5')?'RESET ADMIN TEST ID 5':nextSecret;
  x.save=(out,secrets)=>{const clean=x.sanitize(out,secrets);saved.push(structuredClone(clean));return 'backend/.cache/rag-evidence/'+out.runId+'.json';};
  await lab.runResetTestAdmin();const out=saved.at(-1);
  assert.equal(out.status,'COMPLETE');assert.equal(out.transaction,'COMMITTED');assert.equal(out.httpBeforeCommit,'PASS');assert.equal(out.httpAfterCommit,'PASS');assert.equal(m.state.connections,2);
  assert.equal(out.checks.filter(c=>c.path==='/api/auth/login'&&c.status===200).length,2);assert.equal(out.checks.filter(c=>c.path==='/api/auth/me'&&c.status===200).length,2);
  for(const secret of [nextSecret,dbSecret,oldHash,m.getRow().password])assert.ok(!JSON.stringify({logs,saved}).includes(secret));
 }finally{fs.readFileSync=original.read;fs.writeFileSync=original.write;fs.appendFileSync=original.append;Module._load=original.load;console.log=original.log;x.prompt=original.prompt;x.save=original.save;for(const key of Object.keys(require.cache))if(!cacheBefore.has(key))delete require.cache[key];for(const [key,value]of cacheBefore)require.cache[key]=value;}
});

const ticket=require('../tools/ticket-evidence-lab.cjs');
function multiMock({failUpdate=0,drift=false,ambiguous=false}={}){
 const candidates=Object.fromEntries(Object.keys(ticket.ACCOUNTS).map(k=>[k,crypto.randomBytes(16).toString('hex')]));
 let rows=Object.entries(ticket.ACCOUNTS).map(([key,[email,role]],i)=>({id:i+1,email,role,status:'ACTIVE',password:'OLD_'+key,updated_at:'fixed'})),backup;
 const original=structuredClone(rows),state={updates:0,commits:0,rollbacks:0};
 const c={async query(sql){if(sql.startsWith('SELECT DATABASE'))return [[{db:DATABASE,account:'synthetic_test@localhost'}]];
  if(sql.startsWith('SHOW CREATE'))return [[{'Create Table':'synthetic schema'}]];
  if(sql.startsWith('SHOW GRANTS'))return [[{grant:'GRANT USAGE ON *.* TO `synthetic_test`@`localhost`'},...ticket.TABLES.map(t=>({grant:'GRANT '+(['users','tickets','knowledge_articles','ticket_notifications'].includes(t)?'SELECT, INSERT, UPDATE':'SELECT, INSERT')+' ON `'+DATABASE+'`.`'+t+'` TO `synthetic_test`@`localhost`'}))]];
  const m=/^SELECT \* FROM `(\w+)` ORDER BY id$/.exec(sql);assert.ok(m);return [m[1]==='users'?structuredClone(rows):[]];
 },async execute(sql,args){
  if(sql.startsWith('SELECT * FROM users WHERE id IN'))return [structuredClone(rows)];
  if(sql.startsWith('UPDATE users')){state.updates++;if(state.updates===failUpdate)throw Error('MOCK_UPDATE_FAILURE');assert.match(sql,/SET password = \?, updated_at = updated_at/);const r=rows.find(r=>r.id===args[1]);assert.equal(r.email,args[2]);assert.equal(r.role,args[3]);r.password=args[0];if(drift)r.updated_at='unexpected';return [{affectedRows:1}];}
  if(sql.includes('FROM users WHERE email'))return [structuredClone(rows.filter(r=>r.email===args[0]))];
  if(sql.includes('FROM users WHERE id'))return [rows.filter(r=>r.id===args[0]).map(({password,...r})=>({...r}))];
  assert.fail('Unexpected SQL');
 },async beginTransaction(){backup=structuredClone(rows);},async commit(){state.commits++;if(ambiguous)throw Error('MOCK_COMMIT_UNKNOWN');},async rollback(){state.rollbacks++;rows=structuredClone(backup);},async end(){}};
 const fakeCrypto={async hash(p,cost){assert.equal(cost,12);return 'NEW_'+p;},async compare(p,h){return h==='NEW_'+p||h==='OLD_'+p;}};
 return {c,state,candidates,original,bcrypt:fakeCrypto,get rows(){return rows;}};
}
async function resetMulti(m,options={}){const state={},http=[];try{await ticket.resetSelectedAccounts({connection:m.c,user:'synthetic_test',selected:Object.keys(ticket.ACCOUNTS),candidates:m.candidates,state,confirm:async()=>true,schema:async()=>({structure:'fixed'}),verifyHttp:async(c,key,p,row,phase)=>http.push({key,phase}),freshConnection:async()=>m.c,bcrypt:m.bcrypt,...options});}catch(e){return {state,http,error:e};}return {state,http};}
test('Selection is explicit; no unknown/duplicate keys; password length/UTF-8/uniqueness enforced',()=>{
 assert.deepEqual(ticket.selectResetAccounts('ALL'),Object.keys(ticket.ACCOUNTS));assert.deepEqual(ticket.selectResetAccounts('employee itA'),['employee','itA']);
 for(const input of ['', 'root','employee employee','ADMIN'])assert.throws(()=>ticket.selectResetAccounts(input));
 assert.equal(lab.newPasswordReason('short','short','db'),'TOO_SHORT');assert.equal(lab.newPasswordReason('a'.repeat(73),'a'.repeat(73),'db'),'TOO_LONG_UTF8');
 assert.equal(lab.newPasswordReason('ắ'.repeat(25),'ắ'.repeat(25),'db'),'TOO_LONG_UTF8');assert.equal(lab.newPasswordReason('a'.repeat(12),'b'.repeat(12),'db'),'CONFIRMATION_MISMATCH');
 assert.equal(lab.newPasswordReason('a'.repeat(12),'a'.repeat(12),'db',['a'.repeat(12)]),'PASSWORDS_MUST_DIFFER');
});
test('All selected update in one transaction, five HTTP checks before and after, timestamps preserved',async()=>{
 const m=multiMock(),r=await resetMulti(m);assert.equal(r.error,undefined);assert.equal(m.state.updates,5);assert.equal(m.state.commits,1);assert.equal(m.state.rollbacks,0);assert.equal(r.http.length,10);assert.equal(r.state.allFiveLoginsVerified,true);assert.ok(m.rows.every(u=>u.updated_at==='fixed'));
});
test('Subset preserves unselected passwords; forgotten unselected credential blocks before write',async()=>{
 const m=multiMock();for(const key of Object.keys(ticket.ACCOUNTS))if(key!=='employee')m.candidates[key]=key;
 const r=await resetMulti(m,{selected:['employee']});assert.equal(r.error,undefined);assert.equal(m.state.updates,1);assert.deepEqual(m.rows.slice(1),m.original.slice(1));
 const n=multiMock(),bad=await resetMulti(n,{selected:['employee']});assert.equal(bad.error.safeCode,'UNSELECTED_CURRENT_PASSWORD_NOT_VERIFIED');assert.equal(n.state.updates,0);
});
test('Cancellation, wrong role and duplicate new passwords make zero updates',async()=>{
 const a=multiMock(),cancel=await resetMulti(a,{confirm:async()=>false});assert.equal(cancel.error.safeCode,'CANCELLED_BEFORE_UPDATE');assert.equal(a.state.updates,0);
 const b=multiMock();b.rows[0].role='ADMIN';const wrong=await resetMulti(b);assert.equal(wrong.error.safeCode,'EXACT_FIVE_ACCOUNT_IDENTITY');assert.equal(b.state.updates,0);
 const c=multiMock();c.candidates.itA=c.candidates.employee;assert.equal((await resetMulti(c)).error.safeCode,'NEW_CREDENTIAL_REQUIREMENTS');assert.equal(c.state.updates,0);
});
test('Mid-batch UPDATE error, HTTP precommit error or unrelated drift rolls back all accounts',async()=>{
 for(const opts of [{failUpdate:3},{drift:true},{}]){const m=multiMock(opts),r=await resetMulti(m,Object.keys(opts).length?{}:{verifyHttp:async()=>{throw Error('MOCK_HTTP_FAILURE');}});assert.ok(r.error);assert.equal(r.state.transaction,'ROLLED_BACK');assert.equal(m.state.commits,0);assert.deepEqual(m.rows,m.original);}
});
test('Postcommit verification continues all five and retains COMMITTED without automatic reset',async()=>{
 const m=multiMock(),r=await resetMulti(m,{verifyHttp:async(c,k,p,row,phase)=>{if(phase==='AFTER_COMMIT_NEW_TCP'&&k==='employee')throw Error('MOCK_AFTER_COMMIT_FAILURE');}});
 assert.equal(r.error.safeCode,'POST_COMMIT_LOGIN_NOT_FULLY_VERIFIED');assert.equal(r.state.transaction,'COMMITTED');assert.equal(r.state.httpAfterCommit.length,5);assert.equal(r.state.httpAfterCommit.filter(c=>c.status==='PASS').length,4);assert.equal(m.state.rollbacks,0);assert.equal(m.state.updates,5);
 const ambiguous=multiMock({ambiguous:true}),a=await resetMulti(ambiguous);assert.equal(a.state.transaction,'COMMIT_UNCONFIRMED');assert.equal(ambiguous.state.rollbacks,0);
});
test('Full selected reset entry uses real bcrypt12/HTTP/JWT with fake SQL and hidden input only',{timeout:30000},async()=>{
 const m=multiMock(),x=require('../tools/rag-evidence.cjs'),deployment=require('../tools/ticket-deployment.cjs');
 for(const u of m.rows)u.password=await bcrypt.hash(crypto.randomBytes(16).toString('hex'),4);
 const id='22222222-2222-4222-8222-222222222222',diagnosis={database:DATABASE,scope:'READ_ONLY_FIVE_TEST_ACCOUNTS_REAL_HTTP',status:'DIAGNOSIS_COMPLETE',mainAccessed:false,writesPerformed:false,dataUnchanged:true,schemaUnchanged:true,accounts:Object.entries(ticket.ACCOUNTS).map(([actor,[email,role]],i)=>({actor,id:i+1,email,role,status:'ACTIVE',diagnosis:'PASSWORD_MISMATCH'}))};
 const dbSecret=crypto.randomBytes(24).toString('hex'),saved=[],logs=[],cacheBefore=new Map(Object.entries(require.cache));let last,connections=0;
 const original={read:fs.readFileSync,write:fs.writeFileSync,append:fs.appendFileSync,exists:fs.existsSync,load:Module._load,prompt:x.prompt,save:x.save,inspect:deployment.inspect,log:console.log};
 try{
  fs.readFileSync=function(file,...args){assert.ok(!/[\\/]\.env$/i.test(String(file)));if(String(file).endsWith(id+'.json'))return Buffer.from(JSON.stringify(diagnosis));return original.read.call(this,file,...args);};
  fs.existsSync=function(file){if(String(file).endsWith('ticket-evidence-active.json'))return false;return original.exists.call(this,file);};
  fs.writeFileSync=(file,data)=>{assert.ok(!String(file).endsWith(id+'.json'));assert.match(String(file),/[\\/]backend[\\/]\.cache[\\/]rag-evidence[\\/]/);if(String(file).endsWith('.json'))saved.push(JSON.parse(data));};fs.appendFileSync=(file,data)=>logs.push(String(data));
  x.save=out=>'backend/.cache/rag-evidence/'+out.runId+'.json';
  x.prompt=async(label,hidden)=>{if(label.startsWith('MySQL TEST user'))return 'synthetic_test';if(label.startsWith('MySQL TEST password')){assert.equal(hidden,true);return dbSecret;}if(label.startsWith('Select keys'))return 'ALL';if(label.startsWith('Save passwords'))return 'RESET SELECTED TEST PASSWORDS';assert.equal(hidden,true);if(label.startsWith('NEW '))last=Object.keys(ticket.ACCOUNTS).find(k=>label.includes(ticket.ACCOUNTS[k][0]));return m.candidates[last];};
  Module._load=function(name,...args){if(name==='mysql2/promise')return {createConnection:async options=>{assert.equal(options.database,DATABASE);assert.equal(options.user,'synthetic_test');assert.equal(options.password,dbSecret);connections++;return m.c;}};return original.load.call(this,name,...args);};
  deployment.inspect=async()=>({complete:true});console.log=line=>logs.push(String(line));await ticket.runSelectedReset(id);
  const out=saved.at(-1);assert.equal(out.status,'COMPLETE',out.safeCode);assert.equal(out.transaction,'COMMITTED');assert.equal(out.allFiveLoginsVerified,true);assert.equal(connections,2);assert.equal(m.state.updates,5);assert.ok(m.rows.every(u=>bcrypt.getRounds(u.password)===12));
  assert.equal(out.checks.filter(c=>c.phase==='AFTER_COMMIT_NEW_TCP'&&c.path==='/api/auth/login'&&c.status===200).length,5);assert.equal(out.reservationUnchanged,true);
  const printed=JSON.stringify({saved,logs});for(const secret of [dbSecret,...Object.values(m.candidates),...m.rows.map(u=>u.password)])assert.ok(!printed.includes(secret));
 }finally{
  Object.assign(fs,{readFileSync:original.read,writeFileSync:original.write,appendFileSync:original.append,existsSync:original.exists});Module._load=original.load;x.prompt=original.prompt;x.save=original.save;deployment.inspect=original.inspect;console.log=original.log;
  for(const key of Object.keys(require.cache))if(!cacheBefore.has(key))delete require.cache[key];for(const [key,value]of cacheBefore)require.cache[key]=value;
 }
});
