// Explicitly opted-in, real website/auth/API/MySQL acceptance on a NEW database.
// Never starts the main server, injects identities, mocks API, or writes primary data.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { randomBytes, createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const db = require('../tools/ticket-stage1-database.cjs');
const root = path.resolve(__dirname, '../..');
let pool, actualPool, apiServer, webServer, sourceBackup, restoreEnvironment, reportFile;
let stage = 'preflight';
const report = { mode:'REAL_BROWSER_REAL_JWT_REAL_API_ISOLATED_MYSQL', checks:[], tickets:[] };
const ensure = db.ensure;
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const save = () => { if(reportFile) fs.writeFileSync(reportFile, JSON.stringify(report,null,2)); };
async function checkpoint(label, work) {
  stage=label; const result=await work();report.checks.push({label,pass:true});save();console.log('PASS '+label);return result;
}
async function listen(server) {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return 'http://127.0.0.1:'+server.address().port;
}
async function run() {
  ensure(process.argv.length===3&&process.argv[2]==='--run-isolated','EXPLICIT_ISOLATED_OPT_IN_REQUIRED');
  const config=db.config(); // Load internally; never print environment/credentials.
  const directory=await db.backupPrimary();
  const restored=await db.restoreTest(directory);sourceBackup=restored.backup;
  report.database=restored.name;report.backupDirectory=directory;
  const artifacts=path.join(root,'backend/.cache/ticket-stage4a',restored.name);
  fs.mkdirSync(artifacts,{recursive:true});reportFile=path.join(artifacts,'results.json');save();
  console.log(JSON.stringify({database:restored.name,backupDirectory:directory,restoreVerified:true}));
  pool=mysql.createPool({...config,database:restored.name,connectionLimit:5});
  const c=await pool.getConnection();
  const original={};
  try{
    await db.assertTest(c);
    for(const table of db.TABLES){const [rows]=await c.query('SELECT * FROM '+table+' ORDER BY id');original[table]={ids:rows.map(x=>x.id),hash:hash(rows)};}
    await checkpoint('Fresh backup restores identical source data/schema; migrations 005-007 apply only to isolated DB',async()=>{
      await require('../tools/migrate-ticket-solutions.cjs').migrate(c);
      await require('../tools/migrate-ticket-feedback.cjs').migrateFeedback(c);
      await require('../tools/migrate-ticket-operations.cjs').migrateOperations(c);
      const [foreignKeys]=await c.query("SELECT TABLE_NAME AS t,COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL GROUP BY TABLE_NAME");
      for(const [table,count] of [['ticket_solutions',2],['ticket_feedback',4],['ticket_assignments',5],['ticket_notifications',4]])assert.equal(foreignKeys.find(k=>k.t===table)?.n,count);
      const [[legacy]]=await c.query("SELECT COUNT(*) AS n FROM ticket_solutions s JOIN tickets t ON t.id=s.ticket_id WHERE s.source<>'LEGACY_SNAPSHOT' OR BINARY s.content<>BINARY t.solution OR s.author_id IS NOT NULL OR s.authored_at IS NOT NULL");
      assert.equal(legacy.n,0);
    });
  }finally{c.release();}
  const accounts={};
  await checkpoint('Four isolated ACTIVE accounts have bcrypt cost 12; no existing account changed',async()=>{
    const connection=await pool.getConnection();
    try{
      await db.assertTest(connection);await connection.beginTransaction();
      for(const [key,role] of [['employee','EMPLOYEE'],['itA','IT'],['itB','IT'],['admin','ADMIN']]){
        const password=randomBytes(24).toString('base64url'),encrypted=await bcrypt.hash(password,12);
        const email=key.toLowerCase()+'@stage4a.invalid',name='Nghiệm thu 4A '+key;
        const [row]=await connection.execute('INSERT INTO users (name,email,password,role,status) VALUES (?,?,?,?,?)',[name,email,encrypted,role,'ACTIVE']);
        accounts[key]={id:row.insertId,email,name,role,password};
      }
      await connection.commit();
    }catch(error){await connection.rollback();throw error;}finally{connection.release();}
  });
  // A process-local override only. dotenv does not overwrite pre-set variables.
  // Save/restore env for primary read-only verification after closing this app.
  const prior={DB_NAME:process.env.DB_NAME,JWT_SECRET:process.env.JWT_SECRET};
  restoreEnvironment=()=>{for(const [key,value]of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;};
  process.env.DB_NAME=restored.name;process.env.JWT_SECRET=randomBytes(48).toString('base64url');
  ensure(!require.cache[require.resolve('../src/config/db')],'APP_POOL_ALREADY_IMPORTED');
  actualPool=require('../src/config/db');
  const [[selected]]=await actualPool.query('SELECT DATABASE() AS name');
  ensure(selected.name===restored.name&&/^it_support_rag_ticket_test_\d+_[a-f0-9]{6}$/.test(selected.name),'REAL_APP_DATABASE_GUARD');
  const app=require('../src/app'); // Unmodified real auth, routes, middleware, controllers/models.
  apiServer=http.createServer(app);
  const apiOrigin=await listen(apiServer);report.apiOrigin=apiOrigin;
  const outRelative=path.join('node_modules','.cache','ticket-stage4a',restored.name,'dist');
  const frontend=path.join(root,'frontend'),out=path.join(frontend,outRelative);
  await checkpoint('Independent frontend build uses same-origin API proxy; main ports/config untouched',async()=>{
    const result=spawnSync(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js'),'build','--outDir',outRelative],{
      cwd:frontend,env:{...process.env,VITE_API_URL:'/api'},windowsHide:true,encoding:'utf8',maxBuffer:2*1024*1024,
    });
    ensure(result.status===0&&fs.existsSync(path.join(out,'index.html')),'ACCEPTANCE_BUILD_FAILED');
  });
  let rejectedProxyRequest=0;
  webServer=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname.startsWith('/api/')){
      // This is a real reverse proxy, not an API fixture. Limit this acceptance
      // surface to Ticket/auth plus dashboard GETs; never forward RAG or KB writes.
      const allowed=(req.method==='POST'&&pathname==='/api/auth/login')||
        (req.method==='GET'&&/^\/api\/(auth\/me|health(?:\/db)?|tickets(?:\/.*)?|notifications|knowledge|users)$/.test(pathname))||
        (['POST','PATCH'].includes(req.method)&&/^\/api\/(tickets(?:\/.*)?|notifications\/\d+\/read)$/.test(pathname));
      if(!allowed){rejectedProxyRequest++;res.writeHead(403);res.end();return;}
      const proxy=http.request(apiOrigin+req.url,{method:req.method,headers:req.headers},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
      proxy.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(proxy);return;
    }
    const file=path.resolve(out,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(out+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
  });
  const origin=await listen(webServer);report.webOrigin=origin;
  console.log(JSON.stringify({website:origin,backend:apiOrigin,databaseGuard:true,realAuth:true}));
  await checkpoint('Live backend health/MySQL readiness on guarded test connection',async()=>{
    for(const route of ['/api/health','/api/health/db']){const r=await fetch(origin+route);assert.equal(r.status,200);assert.equal((await r.json()).success,true);}
  });
  try{
    const {runAcceptance}=await import(pathToFileURL(path.join(root,'frontend/scripts/ticket-integration-stage4a.mjs')).href);
    await runAcceptance({origin,accounts,pool,artifacts,checkpoint,report,save});
    assert.equal(rejectedProxyRequest,0);
    await checkpoint('Restored legacy Ticket/users/KB/history unchanged after browser acceptance',async()=>{
      for(const [table,before]of Object.entries(original)){
        const [rows]=await pool.query('SELECT * FROM '+table+' ORDER BY id');const ids=new Set(before.ids);
        assert.equal(hash(rows.filter(x=>ids.has(x.id))),before.hash);
      }
    });
  }finally{await actualPool.end();actualPool=null;}
  report.completed=true;save();
}
run().catch(error=>{
  report.completed=false;report.failure={stage,code:/^[A-Z0-9_]+$/.test(error.code||'')?error.code:'ACCEPTANCE_FAILED'};save();
  // Never serialize stack, request, JWT, SQL, password or original assertion values.
  console.error(JSON.stringify({failed:true,...report.failure}));process.exitCode=1;
}).finally(async()=>{
  for(const server of [webServer,apiServer])if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  if(actualPool)await actualPool.end();if(pool)await pool.end();restoreEnvironment?.();
  if(sourceBackup){try{await db.verifySource(sourceBackup);report.primaryUnchanged=true;console.log('PASS primary database data/schema unchanged');}catch{report.primaryUnchanged=false;console.error('PRIMARY_VERIFICATION_FAILED');process.exitCode=1;}}
  save();console.log(JSON.stringify({completed:report.completed===true,checksPassed:report.checks.length,report:reportFile}));
});
