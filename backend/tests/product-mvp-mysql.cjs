// Focused real-MySQL acceptance. Invoked by the existing guarded TEST launcher.
// Only newly created synthetic fixtures are updated; nothing is deleted.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const bcrypt=require('bcrypt');
const fs=require('node:fs');
const path=require('node:path');
const mysql=require('mysql2/promise');
const db=require('../tools/ticket-stage1-database.cjs');
const deployment=require('../tools/ticket-deployment.cjs');
// SHOW CREATE omits the table counter at 1. Fixtures intentionally advance it;
// preserve every structural clause, including column AUTO_INCREMENT attributes.
const structuralDDL=ddl=>ddl.replace(/ AUTO_INCREMENT=\d+/g,'');

async function run(database){
  db.ensure(db.TEST_NAME.test(database||'')&&database!==db.SOURCE,'TEST_DATABASE_GUARD');
  db.ensure(process.env.DB_NAME===database&&['127.0.0.1','localhost'].includes(process.env.DB_HOST),'TEST_ENV_GUARD');
  db.ensure(process.env.DB_USER&&process.env.DB_PASSWORD&&process.env.DB_USER!=='helpdesk_runtime','TEST_CREDENTIAL_GUARD');
  db.ensure(process.env.DB_USER!=='root'||(process.env.CI==='true'&&process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux'),'LOCAL_ROOT_FORBIDDEN');
  const report={scope:'REAL_HTTP_REAL_MYSQL_TEST',database,checks:[],mainAccessed:false};
  let c,server,pool,phase='connection';
  const check=async(name,work)=>{phase=name;await work();report.checks.push({name,status:'PASS'});console.log(JSON.stringify({check:name,status:'PASS'}));};
  try{
    c=await mysql.createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database,charset:'utf8mb4',dateStrings:true});
    const [[identity]]=await c.query('SELECT DATABASE() AS db,VERSION() AS version');
    db.ensure(identity.db===database,'TEST_IDENTITY_MISMATCH');report.mysqlVersion=identity.version;
    db.ensure((await deployment.inspect(c)).complete,'TEST_SCHEMA_INCOMPLETE');
    const originals={};
    for(const table of db.EXTENDED_TABLES){const [rows]=await c.query(`SELECT * FROM ${table} ORDER BY id`);originals[table]={ids:rows.map(r=>r.id),hash:db.digest(JSON.stringify(rows))};}
    const schema=await db.schema(c);
    phase='Create isolated TEST account fixtures';
    const label='MVP'+crypto.randomBytes(5).toString('hex'),accounts={};
    for(const [key,role] of [['employee','EMPLOYEE'],['other','EMPLOYEE'],['it','IT'],['itOther','IT'],['admin','ADMIN']]){
      const password=crypto.randomBytes(24).toString('hex'),email=`${label}-${key}@test.invalid`;
      const [row]=await c.execute('INSERT INTO users(name,email,password,role,status) VALUES (?,?,?,?,?)',[`TEST ${key}`,email,await bcrypt.hash(password,12),role,'ACTIVE']);
      accounts[key]={id:row.insertId,email,password,role};
    }
    process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');
    const app=require('../src/app');pool=require('../src/config/db');
    server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
    const origin=`http://127.0.0.1:${server.address().port}`,tokens={};
    async function call(role,route,method='GET',body,expected=200){
      const r=await fetch(origin+'/api'+route,{method,signal:AbortSignal.timeout(15000),headers:{...(tokens[role]?{Authorization:`Bearer ${tokens[role]}`}:{ }),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
      assert.equal(r.status,expected,'Unexpected HTTP status');return r;
    }
    await check('Real bcrypt login and JWT identity for three roles',async()=>{
      for(const role of ['employee','it','admin']){const a=accounts[role],r=await call(role,'/auth/login','POST',{email:a.email,password:a.password});const data=await r.json();assert.equal(data.user.id,a.id);tokens[role]=data.token;}
    });
    phase='Create isolated TEST ticket fixtures';
    const fixtures=[];
    for(const [index,owner,assignee,status,title] of [[0,'employee','it','IN_PROGRESS',`=SUM(1,2) ${label} Máy in "văn phòng"\nDòng 2`],[1,'other','it','NEW',label+' Người khác'],[2,'employee','itOther','CLOSED',label+' IT khác']]){
      const [r]=await c.execute('INSERT INTO tickets(code,title,description,created_by,assigned_to,status,priority) VALUES (?,?,?,?,?,?,?)',[`${label}-${index}`,title,'INTERNAL_MVP_DO_NOT_EXPORT',accounts[owner].id,accounts[assignee].id,status,index===0?'HIGH':'LOW']);fixtures.push({id:r.insertId,code:`${label}-${index}`});
    }
    const [solution]=await c.execute("INSERT INTO ticket_solutions(ticket_id,version,content,author_id,authored_at,source) VALUES (?,1,?,?,CURRENT_TIMESTAMP,'IT_SUBMISSION')",[fixtures[0].id,'Giải pháp TEST',accounts.it.id]);
    const [history]=await c.execute("INSERT INTO ticket_history(ticket_id,actor_id,old_status,new_status,note) VALUES (?,?,'RESOLVED','IN_PROGRESS',?)",[fixtures[0].id,accounts.employee.id,'INTERNAL_MVP_DO_NOT_EXPORT']);
    await c.execute("INSERT INTO ticket_feedback(ticket_id,solution_id,actor_id,history_id,type,reason,request_key) VALUES (?,?,?,?,'REWORK',?,?)",[fixtures[0].id,solution.insertId,accounts.employee.id,history.insertId,'INTERNAL_MVP_DO_NOT_EXPORT',crypto.randomUUID()]);
    function parseCsv(text){const rows=[];let row=[],cell='',quoted=false;text=text.replace(/^\uFEFF/,'');for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(cell);cell='';}else if(ch==='\r'&&text[i+1]==='\n'&&!quoted){row.push(cell);rows.push(row);row=[];cell='';i++;}else cell+=ch;}return rows;}
    for(const role of ['employee','it','admin'])await check(`CSV ${role} ownership, eight columns and privacy`,async()=>{
      const response=await call(role,'/tickets/export.csv?search='+label);const bytes=Buffer.from(await response.arrayBuffer());assert.deepEqual([...bytes.subarray(0,3)],[239,187,191]);const text=bytes.toString('utf8'),rows=parseCsv(text);
      assert.ok(rows.every(r=>r.length===8));const expected=role==='employee'?[fixtures[0].code,fixtures[2].code]:role==='it'?[fixtures[0].code,fixtures[1].code]:fixtures.map(f=>f.code);assert.deepEqual(rows.slice(1).map(r=>r[0]).sort(),expected.sort());
      assert.ok(!text.includes('INTERNAL_MVP_DO_NOT_EXPORT'));assert.ok(!text.includes(accounts.employee.email));assert.ok(rows.find(r=>r[0]===fixtures[0].code)[1].startsWith("'=SUM"));assert.ok(text.includes('Máy in'));assert.equal(rows.find(r=>r[0]===fixtures[0].code)[7],'Có');
    });
    await check('CSV real SQL combined filters and literal wildcard',async()=>{
      const r=await call('admin',`/tickets/export.csv?search=${label}&status=IN_PROGRESS&priority=HIGH&quick=rework`);assert.equal(parseCsv(await r.text()).length,2);
      assert.equal(parseCsv(await (await call('admin','/tickets/export.csv?search='+encodeURIComponent(label+'%_'))).text()).length,1);
      await call('admin','/tickets/export.csv?priority=BAD','GET',undefined,400);
      await call('anonymous','/tickets/export.csv','GET',undefined,401);
    });
    await check('Profile real UPDATE, reread and no access or credential changes',async()=>{
      const [before]=await c.query('SELECT * FROM users ORDER BY id');
      await call('employee','/auth/me','PATCH',{name:'  Tên mới kiểm thử  '});
      const me=await (await call('employee','/auth/me')).json();assert.equal(me.user.name,'Tên mới kiểm thử');
      const [after]=await c.query('SELECT * FROM users ORDER BY id');
      for(let i=0;i<before.length;i++){if(before[i].id===accounts.employee.id){const {name,updated_at,...rest}=after[i];const {name:old,updated_at:oldTime,...oldRest}=before[i];assert.deepEqual(rest,oldRest);assert.equal(name,'Tên mới kiểm thử');}else assert.deepEqual(after[i],before[i]);}
    });
    await check('Profile rejects protected fields and other account targets',async()=>{
      for(const field of ['role','status','email','password','userId'])await call('employee','/auth/me','PATCH',{name:'Invalid',[field]:accounts.other.id},400);
      await call('employee','/auth/me','PATCH',{name:' '},400);
      await call('anonymous','/auth/me','PATCH',{name:'Invalid'},401);
    });
    phase='Create isolated TEST knowledge fixtures';
    const kb=[];
    for(let i=0;i<24;i++){const status=i===22?'DRAFT':i===23?'ARCHIVED':'PUBLISHED';const [r]=await c.execute('INSERT INTO knowledge_articles(code,title,content,status,created_by) VALUES (?,?,?,?,?)',[`${label}K${i}`,`${label} Máy in ${i}`,`Nội dung ${label} điện mạng keywordcontent literal%_! <script>TEST</script>`,status,accounts.admin.id]);kb.push(r.insertId);}
    async function search(role,q,extra=''){return (await call(role,'/knowledge/search?q='+encodeURIComponent(q)+extra)).json();}
    await check('KB real code/title/content search and PUBLISHED ownership',async()=>{
      for(const q of [`${label}K0`,`${label} Máy in`,`${label} điện mạng`])assert.ok((await search('employee',q)).articles.length>0);
      const employee=await search('employee',label,'&limit=50');assert.equal(employee.articles.length,22);assert.ok(employee.articles.every(a=>a.status==='PUBLISHED'&&a.content===undefined));
      for(const role of ['it','admin'])assert.equal((await search(role,label,'&limit=50')).articles.length,24);
      await call('employee','/knowledge/search?q=x&status=DRAFT','GET',undefined,403);
    });
    await check('KB real pagination, literal wildcard and injection resistance',async()=>{
      const first=await search('employee',label),second=await search('employee',label,'&offset=20');assert.equal(first.articles.length,20);assert.equal(first.nextOffset,20);assert.equal(second.articles.length,2);assert.equal(second.nextOffset,null);assert.ok(!first.articles.some(a=>second.articles.some(b=>b.id===a.id)));
      assert.equal((await search('employee',"' OR 1=1 -- "+label)).articles.length,0);
      assert.equal((await search('employee','literal%_!','&limit=50')).articles.filter(a=>kb.includes(a.id)).length,22);
      assert.equal((await search('employee',label+'%_!')).articles.length,0);
      assert.ok(first.articles.every(a=>Array.from(a.snippet).length<=242));
    });
    await check('Vietnamese accent behavior measured on actual collation',async()=>{
      const [columns]=await c.query("SHOW FULL COLUMNS FROM knowledge_articles WHERE Field IN ('title','content')");report.collations=columns.map(r=>({column:r.Field,collation:r.Collation}));
      const accented=await search('employee',label+' Máy in','&limit=50'),plain=await search('employee',label+' May in','&limit=50');assert.equal(accented.articles.length,22);
      report.vietnamese={accentedMatches:accented.articles.length,unaccentedMatches:plain.articles.length,equivalent:JSON.stringify(accented.articles.map(a=>a.id))===JSON.stringify(plain.articles.map(a=>a.id))};
    });
    await check('Existing TEST rows and schema preserved (only new synthetic fixtures added)',async()=>{
      for(const table of db.EXTENDED_TABLES){const [rows]=await c.query(`SELECT * FROM ${table} ORDER BY id`);assert.equal(db.digest(JSON.stringify(rows.filter(r=>originals[table].ids.includes(r.id)))),originals[table].hash);}
      const after=await db.schema(c);assert.deepEqual(Object.keys(after).sort(),Object.keys(schema).sort());
      for(const table of Object.keys(schema))assert.equal(structuralDDL(after[table]),structuralDDL(schema[table]),'Schema structure changed: '+table);
    });
    report.status='PASS';report.syntheticRows={users:5,tickets:3,solutions:1,history:1,feedback:1,knowledge:24};
  }catch(error){report.status='FAIL';report.failedCheckpoint=phase;report.safeCode=/^[A-Z_]{4,80}$/.test(error.code||'')?error.code:'ASSERTION_OR_RUNTIME_FAILURE';}
  finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(pool)await pool.end();if(c)await c.end();
    const output=path.resolve(__dirname,'../.cache',`product-mvp-mysql-${Date.now()}.json`);fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,passed:report.checks.length,report:output,mainAccessed:false}));}
  if(report.status!=='PASS')throw new Error('MVP_MYSQL_FAILED');return report;
}
module.exports={run,structuralDDL};
