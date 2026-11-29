// One headed browser/context/page. Operator types credentials directly into the website.
// This file never reads passwords, login bodies, headers, cookies or token values into Node.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { guardContext, observeSession, readApi } from './stage4d-session.mjs';
import { checkMainRole } from './stage4d-main-checks.mjs';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = JSON.parse(fs.readFileSync(path.join(frontend, '../backend/.cache/stage4d-current.json'), 'utf8')).root;
const directory = path.join(root, 'manual-' + Date.now());
fs.mkdirSync(directory);
fs.writeFileSync(path.join(root, 'manual-current.json'), JSON.stringify({ directory }));
const report = { scope:'MAIN_REAL_MANUAL_LOGIN_READ_ONLY', state:'STARTING', roles:[], blockedRequests:[], pageErrors:0, extraPages:0 };
const save = () => fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify(report, null, 2));
const webOrigin = 'http://127.0.0.1:5173', apiOrigin = 'http://127.0.0.1:5000';
const browser = await chromium.launch({ headless:false, args:['--start-maximized'] });
const context = await browser.newContext({ viewport:null, serviceWorkers:'block', acceptDownloads:false });
context.setDefaultTimeout(15000);
context.setDefaultNavigationTimeout(20000);
await guardContext(context, { webOrigin, apiOrigin, blocked:item=>{report.blockedRequests.push(item);save()} });
report.auth = observeSession(context, apiOrigin, () => save());
await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
  document.title = '[STAGE 4D] IT Helpdesk AI';
}));
const page = await context.newPage();
context.on('page', extra => { if(extra!==page){report.extraPages++;save();extra.close().catch(()=>{})} });
page.on('pageerror', () => { report.pageErrors++; save(); });
page.on('console', message => { if(message.type()==='error'){report.consoleErrors=(report.consoleErrors||0)+1;save()} });
const pause = () => new Promise(resolve => setTimeout(resolve, 1000));
let authChecked = null;
try {
  await page.goto(webOrigin);
  report.geometry = await page.evaluate(() => ({ innerWidth,innerHeight,outerWidth,outerHeight,scale:visualViewport.scale,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight }));
  report.state='WAITING_LOGIN'; report.expectedRole='EMPLOYEE'; save();
  console.log('STAGE4D_READY: one page, manual login, no writes, no credential capture');
  while(!page.isClosed()&&!fs.existsSync(path.join(directory,'stop'))){
    await pause(); report.lastPoll=new Date().toISOString();
    if(report.state==='STOPPED_ON_CHECK_FAILURE'||report.state==='ALL_ROLES_CHECKED'){save();continue}
    const role=report.auth.role;
    if(!role||report.auth.phase!=='SESSION_VERIFIED'){save();continue}
    if(role!==report.expectedRole){report.state='WRONG_ROLE_PLEASE_LOG_OUT';save();continue}
    if(authChecked===role){save();continue}
    authChecked=role;
    // Backend verification drives acceptance; app-shell is checked afterwards, not a gate on auth observation.
    const me=await readApi(page,apiOrigin,'/auth/me');
    if(me.status!==200||me.body?.user?.role!==role)throw new Error('AUTH_ME_NOT_VERIFIED');
    report.state='CHECKING_'+role;save();
    await page.locator('.app-shell').waitFor({state:'visible'});
    await checkMainRole(page,me.body.user,report,save);
    if(report.roles.at(-1).status!=='PASS'){report.state='STOPPED_ON_CHECK_FAILURE';save();continue}
    await page.getByRole('button',{name:'Đăng xuất',exact:true}).click();
    await page.locator('#email').waitFor();
    report.auth.role=null;report.auth.phase='WAITING_LOGIN';
    report.expectedRole=['EMPLOYEE','IT','ADMIN'][report.roles.length]||null;
    report.state=report.expectedRole?'WAITING_LOGIN':'ALL_ROLES_CHECKED';
    await page.evaluate(role=>{document.title='[STAGE 4D] '+(role?'Đăng nhập '+role:'Hoàn tất')+' — IT Helpdesk AI'},report.expectedRole);
    save();console.log('STAGE4D_ROLE_COMPLETE '+role);
  }
} catch(error) {
  report.state='STOPPED_ON_CHECK_FAILURE';
  report.safeCode=/^[A-Z_]+$/.test(error.message||'')?error.message:'AUTOMATION_CHECK_FAILED';save();
  // Do not destroy the operator's page on failure. Manual inspection remains possible under the guard.
  while(!page.isClosed()&&!fs.existsSync(path.join(directory,'stop')))await pause();
} finally {
  report.finishedAt=new Date().toISOString();save();await browser.close();
}
