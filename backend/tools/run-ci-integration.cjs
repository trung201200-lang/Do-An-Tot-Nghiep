// GitHub-hosted runner only: fresh Docker MySQL, generated secrets in memory.
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { prepare } = require('./prepare-ci-database.cjs');
const { ensure } = require('./ticket-stage1-database.cjs');
function guard(env) {
  ensure(env.CI === 'true' && env.GITHUB_ACTIONS === 'true' && process.platform === 'linux', 'CI_ONLY');
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function ready(check, attempts = 60) {
  for(let i=0;i<attempts;i++){try{if(await check())return;}catch{}await sleep(1000);}
  throw new Error('CI_SERVICE_NOT_READY');
}
async function run() {
  guard(process.env);
  const root = path.resolve(__dirname,'../..'), suffix = Date.now()+'_'+randomBytes(3).toString('hex');
  const env = {...process.env, DB_HOST:'127.0.0.1', DB_PORT:'3307', DB_USER:'root',
    DB_PASSWORD:randomBytes(32).toString('hex'), DB_NAME:'it_support_rag_ticket_test_'+suffix,
    RAG_PROVIDER:'ollama', OLLAMA_BASE_URL:'http://127.0.0.1:11434', OLLAMA_MODEL:'qwen2.5:1.5b',
    NODE_ENV:'test', RAG_DIAGNOSTICS:'false', VITE_API_URL:'/api'};
  env.ACCEPTANCE_DATABASE=env.DB_NAME;
  const container='helpdesk-ci-'+suffix, children=[]; let started=false;
  try {
    const docker=spawnSync('docker',['run','--detach','--rm','--name',container,'--publish','127.0.0.1:3307:3306',
      '--env','MYSQL_ROOT_PASSWORD','--env','MYSQL_ROOT_HOST','mysql:8.0.43'],{
      env:{...env,MYSQL_ROOT_PASSWORD:env.DB_PASSWORD,MYSQL_ROOT_HOST:'%'},stdio:'pipe',timeout:180000});
    ensure(docker.status===0,'CI_MYSQL_START_FAILED');started=true;
    await ready(async()=>{let c;try{c=await mysql.createConnection({host:env.DB_HOST,port:Number(env.DB_PORT),user:env.DB_USER,password:env.DB_PASSWORD});await c.query('SELECT 1');return true;}finally{if(c)await c.end();}});
    await prepare(env);
    const mvp=spawnSync(process.execPath,[path.join(__dirname,'acceptance-server.cjs'),'--verify-mvp',env.DB_NAME],{cwd:path.join(root,'backend'),env,stdio:'inherit',timeout:120000});
    ensure(mvp.status===0,'MVP_MYSQL_FAILED');
    children.push(spawn(process.execPath,[path.join(__dirname,'acceptance-server.cjs'),'--database',env.DB_NAME],{cwd:path.join(root,'backend'),env,stdio:'ignore'}));
    children.push(spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','vite.test.config.mjs'],{cwd:path.join(root,'frontend'),env,stdio:'ignore'}));
    await ready(async()=> (await fetch('http://127.0.0.1:5001/api/health/db',{signal:AbortSignal.timeout(2000)})).ok);
    await ready(async()=> (await fetch('http://127.0.0.1:5174',{signal:AbortSignal.timeout(2000)})).ok);
    const test=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test'],{cwd:path.join(root,'frontend'),env,stdio:'inherit'});
    children.push(test);
    const status=await new Promise((resolve,reject)=>{test.on('error',reject);test.on('exit',resolve);});
    ensure(status===0,'CI_INTEGRATION_FAILED');
  } finally {
    for(const child of children)if(child.exitCode===null)child.kill('SIGTERM');
    // Only this freshly created disposable CI container; never a local/main DB.
    if(started)spawnSync('docker',['stop','--time','5',container],{stdio:'ignore',timeout:15000});
  }
}
module.exports={guard};
if(require.main===module)run().catch(()=>{console.error('CI_INTEGRATION_FAILED');process.exitCode=1;});
