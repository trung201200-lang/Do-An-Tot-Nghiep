// Real UI/HTTP acceptance, launched ONLY by the guarded TEST parent via IPC.
// Credentials live in memory. Never use the legacy support/global-setup modules.
import { chromium } from '@playwright/test';
import { browserOptions, contextOptions } from '../playwright.security.config.mjs';
const ensure = (ok, code) => { if (!ok) throw Object.assign(new Error(), { safeCode: code }); };
export function validateRequest(data) {
  const url = new URL(data.origin);
  ensure(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port
    && !['3306','5000','5001','5173','5174','11434'].includes(url.port)
    && !url.username && !url.password && url.pathname === '/', 'ISOLATED_TEST_ORIGIN_REQUIRED');
  ensure(data.ids?.ticket > 0 && data.ids?.article > 0, 'FIXTURE_IDS_REQUIRED');
  ensure(data.accounts?.length === 3 && data.accounts.every(a =>
    ['EMPLOYEE','IT','ADMIN'].includes(a.role) && a.email.endsWith('@evidence.invalid')), 'TEST_ACCOUNTS_REQUIRED');
}
async function run(data) {
  validateRequest(data);
  const result = { status: 'RUNNING', scope: 'REAL_UI_HTTP_TEST', roles: [], requests: [] };
  let browser, stage = 'browser_start';
  try {
    browser = await chromium.launch(browserOptions);
    const context = await browser.newContext(contextOptions);
    await context.addInitScript(() => { window.__securityXss = 0; });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== data.origin) return route.abort();
      if (!['GET','HEAD'].includes(request.method()) &&
        !(request.method() === 'POST' && url.pathname === '/api/auth/login')) return route.abort();
      await route.continue();
    });
    const page = await context.newPage();page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror', () => errors.push('PAGE_ERROR'));
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.pathname.startsWith('/api/')) result.requests.push({method:response.request().method(),path:url.pathname,status:response.status()});
    });
    const inert = async scope => {
      ensure(await page.evaluate(() => window.__securityXss) === 0, 'XSS_EXECUTED');
      ensure(await scope.locator('script,img[onerror],svg[onload]').count() === 0, 'XSS_UNSAFE_DOM');
      ensure(errors.length === 0, 'BROWSER_RUNTIME_ERROR');
    };
    for (const account of data.accounts) {
      stage = 'login_' + account.role;
      await page.goto(data.origin);
      await page.locator('#email').fill(account.email);
      await page.locator('#password').fill(account.password);
      const loginPromise = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/login' && r.request().method() === 'POST');
      await page.locator('.login-submit').click();
      const login = await loginPromise;ensure(login.status() === 200, 'BROWSER_REAL_LOGIN_FAILED');
      const user = (await login.json()).user;
      ensure(user.id === account.id && user.role === account.role && user.status === 'ACTIVE', 'BROWSER_ROLE_MISMATCH');
      await page.locator('.app-shell').waitFor();
      stage = 'ticket_' + account.role;
      await page.getByRole('navigation', {name:'Điều hướng chính'}).getByRole('button', {name:'Yêu cầu hỗ trợ',exact:true}).click();
      await page.locator('#ticket-search').fill(data.payload);
      await page.locator(`[data-open-ticket="${data.ids.ticket}"]`).first().waitFor();
      await inert(page.locator('.ticket-page'));
      await page.locator(`[data-open-ticket="${data.ids.ticket}"]`).first().click();
      await page.getByRole('heading', {name:/Chi tiết TKT-/}).waitFor();
      ensure((await page.locator('.ticket-page').innerText()).includes(data.payload),'TICKET_PAYLOAD_NOT_DISPLAYED');
      await inert(page.locator('.ticket-page'));
      stage = 'knowledge_' + account.role;
      await page.getByRole('navigation',{name:'Điều hướng chính'}).getByRole('button',{name:'Kho kiến thức',exact:true}).click();
      await page.locator('#kb-search').fill(data.payload);
      await page.locator(`[data-open-article="${data.ids.article}"]`).waitFor();
      await inert(page.locator('.knowledge-page'));
      await page.locator(`[data-open-article="${data.ids.article}"]`).click();
      await page.locator('.kb-content').waitFor();
      ensure((await page.locator('.kb-content').innerText()).includes(data.payload),'KB_PAYLOAD_NOT_DISPLAYED');
      await inert(page.locator('.knowledge-page'));
      result.roles.push({role:account.role,identity:'PASS',storedTicket:'PASS',storedKnowledge:'PASS',searchRendering:'PASS',xssExecution:false});
      await page.getByRole('button',{name:'Đăng xuất',exact:true}).click();
      await page.locator('#email').waitFor();
    }
    ensure(result.requests.filter(r=>r.status>=400).length===0,'BROWSER_HTTP_ERROR');
    result.status='PASS';
  }catch(error){result.status='FAIL';result.stage=stage;result.safeCode=/^[A-Z_]{3,80}$/.test(error.safeCode||'')?error.safeCode:'BROWSER_ASSERTION_OR_TIMEOUT';}
  finally{if(browser)await browser.close();data.accounts.forEach(a=>a.password='');}
  return result;
}
if (process.send) process.once('message', async data => {
  try { const result=await run(data);process.send(result);process.exitCode=result.status==='PASS'?0:1; }
  catch { process.send({status:'FAIL',safeCode:'BROWSER_GUARD_FAILED'});process.exitCode=1; }
  finally { process.disconnect(); }
});
