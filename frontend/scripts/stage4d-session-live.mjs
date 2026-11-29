// Focused login/observer regression against the EXISTING isolated test database.
// No seed, migrations, main credentials, traces, screenshots or videos.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { accounts, connect, guard, target, db, mainSnapshot } from '../e2e/support.mjs';
import { guardContext, observeSession, readApi } from './stage4d-session.mjs';
const root=JSON.parse(fs.readFileSync('../backend/.cache/stage4d-current.json','utf8')).root;
const output=path.join(root,'session-live-'+Date.now()+'.json');
const report={scope:'REAL_AUTH_EXISTING_TEST_DB',database:target,checks:[],requests:[]};
const check=(label,ok)=>{report.checks.push({label,status:ok?'PASS':'FAIL'});if(!ok)throw new Error('CHECK_FAILED')};
let backend,server,browser,c;
try{
 c=await connect();await guard(c);
 const before=await db.snapshot(c),schema=await db.schema(c),mainBefore=await mainSnapshot();
 const credentials=accounts();
 // Do not touch a server already owned by another task.
 let inUse=false;try{await fetch('http://127.0.0.1:5001/api/health',{signal:AbortSignal.timeout(1000)});inUse=true}catch{}
 check('TEST_PORT_AVAILABLE',!inUse);
 backend=spawn(process.execPath,['tools/acceptance-server.cjs','--database',target],{cwd:path.resolve('../backend'),windowsHide:true,stdio:'ignore'});
 let ready=false;
 for(let n=0;n<60;n++){if(backend.exitCode!==null)break;try{ready=(await fetch('http://127.0.0.1:5001/api/health',{signal:AbortSignal.timeout(1000)})).ok}catch{}if(ready)break;await new Promise(r=>setTimeout(r,250))}
 check('REAL_TEST_BACKEND_READY',ready);
 server=await createServer({configFile:false,envFile:false,define:{'import.meta.env.VITE_API_URL':JSON.stringify('/api')},server:{host:'127.0.0.1',port:5174,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:5001',changeOrigin:true}}}});await server.listen();
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',acceptDownloads:false});context.setDefaultTimeout(15000);
 const origin='http://127.0.0.1:5174',blocked=[];
 await guardContext(context,{webOrigin:origin,apiOrigin:origin,blocked:r=>blocked.push(r)});
 const state=observeSession(context,origin); const page=await context.newPage();
 for(const key of ['employee','itA','admin']){
  const account=credentials[key];
  await page.goto(origin);await page.locator('#email').fill(account.email);await page.locator('#password').fill(account.password);
  const response=page.waitForResponse(r=>r.url()===origin+'/api/auth/login'&&r.request().method()==='POST');
  await page.locator('.login-submit').click();check(account.role+'_LOGIN_HTTP_200',(await response).status()===200);
  for(let n=0;n<100&&state.role!==account.role;n++)await new Promise(r=>setTimeout(r,100));
  check(account.role+'_OBSERVER_BACKEND_ROLE',state.phase==='SESSION_VERIFIED'&&state.role===account.role);
  const me=await readApi(page,origin,'/auth/me');check(account.role+'_ME_IDENTITY',me.status===200&&me.body.user.id===account.id&&me.body.user.role===account.role);
  await page.locator('.app-shell').waitFor();check(account.role+'_APP_SHELL',true);
  await page.getByRole('button',{name:'Đăng xuất',exact:true}).click();await page.locator('#email').waitFor();
  check(account.role+'_LOGOUT',await page.evaluate(()=>sessionStorage.getItem('it_support_token')===null));
 }
 const rejected=await page.evaluate(async()=>{try{await fetch('/api/tickets',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return false}catch{return true}});
 check('WRITE_BLOCKED_BEFORE_NETWORK',rejected&&blocked.some(r=>r.method==='POST'&&r.path==='/api/tickets'));
 check('ONE_CONTEXT_ONE_PAGE',browser.contexts().length===1&&context.pages().length===1);
 check('TEST_DATA_SCHEMA_UNCHANGED',JSON.stringify(before)===JSON.stringify(await db.snapshot(c))&&db.sameSchema(schema,await db.schema(c)));
 const mainAfter=await mainSnapshot();check('MAIN_DATA_SCHEMA_UNCHANGED',JSON.stringify(mainBefore)===JSON.stringify(mainAfter));
 report.requests=state.requests;report.status='PASS';
}catch{report.status='FAIL';report.safeCode='ISOLATED_LOGIN_REGRESSION_FAILED'}
finally{
 if(browser)await browser.close();if(server)await server.close();if(c)await c.end();if(backend&&backend.exitCode===null)backend.kill();
 fs.writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({evidence:output,status:report.status,checks:report.checks}));if(report.status!=='PASS')process.exitCode=1;
}
