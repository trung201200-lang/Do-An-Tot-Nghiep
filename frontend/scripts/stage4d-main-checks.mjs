// Reuses the Stage 4D read-only checks; no account/password input or data mutations.
import { createRequire } from 'node:module';
import { readApi } from './stage4d-session.mjs';
const require=createRequire(new URL('../../backend/package.json',import.meta.url));
const db=require('./tools/ticket-stage1-database.cjs');
export async function checkMainRole(page,user,report,save){
 const get=endpoint=>readApi(page,'http://127.0.0.1:5000',endpoint);
 const nav=async label=>{await page.locator('.sidebar__nav').getByRole('button',{name:label,exact:true}).click()};
 const check=(r,name,ok)=>{r.checks.push({name,status:ok?'PASS':'FAIL'});save();if(!ok)throw new Error('READ_ONLY_ASSERTION_FAILED')};
 const row={role:user.role,status:'RUNNING',checks:[],rag:[]};report.roles.push(row);save();
 const c=await db.connect();
 try{
  const [[selected]]=await c.query('SELECT DATABASE() AS name');check(row,'MAIN_DATABASE',selected.name===db.SOURCE);
  const [[identity]]=await c.query('SELECT id,role,status FROM users WHERE id=?',[user.id]);check(row,'REAL_IDENTITY',identity?.role===user.role&&identity.status==='ACTIVE');
  const [tickets]=await c.query('SELECT id,status,created_by,assigned_to,solution FROM tickets ORDER BY id');const expected=user.role==='EMPLOYEE'?tickets.filter(t=>t.created_by===user.id):tickets;
  const response=await get('/tickets');check(row,'TICKETS_API_VS_SQL',response.status===200&&JSON.stringify(response.body.tickets.map(t=>t.id).sort((a,b)=>a-b))===JSON.stringify(expected.map(t=>t.id)));
  await nav('Tổng quan');await page.locator('[data-source="tickets"][data-source-status="success"]').waitFor({timeout:15000});
  for(const status of ['NEW','RECEIVED','IN_PROGRESS','RESOLVED','CLOSED'])check(row,'DASHBOARD_'+status,Number(await page.locator(`[data-source="tickets"] [data-distribution="${status}"] strong`).textContent())===expected.filter(t=>t.status===status).length);
  check(row,'ADMIN_MENU',await page.locator('.sidebar__nav').getByRole('button',{name:'Quản lý người dùng',exact:true}).count()===(user.role==='ADMIN'?1:0));
  const kb=await get('/knowledge');const [articles]=await c.query('SELECT id,status FROM knowledge_articles ORDER BY id');const expectedKb=user.role==='EMPLOYEE'?articles.filter(a=>a.status==='PUBLISHED'):articles;
  check(row,'KB_API_VS_SQL',kb.status===200&&JSON.stringify(kb.body.articles.map(a=>a.id).sort((a,b)=>a-b))===JSON.stringify(expectedKb.map(a=>a.id)));
  const users=await get('/users');check(row,'USERS_PERMISSION',users.status===(user.role==='ADMIN'?200:403));
  const notifications=await get('/notifications');check(row,'NOTIFICATIONS_PERMISSION',notifications.status===(user.role==='EMPLOYEE'?403:200));
  if(user.role!=='EMPLOYEE'){await page.getByRole('button',{name:'Thông báo',exact:true}).click();await page.locator('#notification-panel').waitFor();check(row,'NOTIFICATION_EMPTY_UI',notifications.body.notifications.length===0&&await page.locator('#notification-panel').getByText('Chưa có thông báo.',{exact:true}).isVisible());await page.getByRole('button',{name:'Thông báo',exact:true}).click();}
  const t=tickets.find(t=>t.id===149);if(expected.some(t=>t.id===149)){
   const detail=await get('/tickets/149');check(row,'TKT149_API',detail.status===200&&detail.body.ticket.solution===t.solution&&detail.body.ticket.history.length===9&&detail.body.ticket.status==='IN_PROGRESS');
   await nav('Yêu cầu hỗ trợ');await page.locator('#ticket-search').fill('TKT-000149');await page.locator('[data-open-ticket="149"]:visible').click();await page.locator('.ticket-detail').waitFor();check(row,'TKT149_TIMELINE',await page.locator('.ticket-timeline > li').count()===9);
   if(Array.isArray(detail.body.ticket.solutions))check(row,'LEGACY_SOLUTION_HISTORY',detail.body.ticket.solutions.some(s=>s.source==='LEGACY_SNAPSHOT'&&s.content===t.solution)&&await page.locator('.ticket-solutions').isVisible());
  }
  await nav('Kho kiến thức');await page.locator('[data-open-article]:visible').first().click();await page.locator('.kb-detail').waitFor();check(row,'KB_DETAIL_UI',true);
  if(user.role==='ADMIN'){await nav('Quản lý người dùng');await page.locator('.user-management').waitFor();check(row,'USERS_UI',true)}
  await nav('Tổng quan');
  const metrics=await page.context().newCDPSession(page);
  try{for(const width of [390,320]){await metrics.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});check(row,'RESPONSIVE_'+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))}}
  finally{await metrics.send('Emulation.clearDeviceMetricsOverride');await metrics.detach()}
  if(user.role==='EMPLOYEE'){
   await nav('Trợ lý AI');for(const [label,question,code]of [['wifi','Máy tính không kết nối được Wi-Fi văn phòng, hãy hướng dẫn cách xử lý.','KB-000008'],['printer','Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?','KB-000009'],['outside','Hãy dự đoán đội vô địch World Cup năm 2030 và giá vàng năm 2040.',null]]){
    await page.locator('#rag-question').fill(question);const pending=page.waitForResponse(r=>r.url().endsWith('/api/rag/ask')&&r.request().method()==='POST',{timeout:65000});const started=Date.now();await page.getByRole('button',{name:'Gửi câu hỏi',exact:true}).click();const r=await pending,b=await r.json();row.rag.push({label,http:r.status(),latencyMs:Date.now()-started,answered:b.answered,sources:b.sources?.map(s=>s.code)||[],code:b.code||null});save();check(row,'RAG_'+label,r.status()===200&&b.answered===Boolean(code)&&(!code?b.sources.length===0:b.sources.some(s=>s.code===code)));
    if(code){const button=page.locator('.rag-turn').last().locator(`[data-source-code="${code}"]`);await button.click();await page.locator('.rag-source-dialog .kb-detail').waitFor();await page.getByRole('button',{name:'Đóng bài tham khảo',exact:true}).click();check(row,'RAG_SOURCE_'+label,true)}
   }
  }
  row.status='PASS';
 }catch(e){row.status='FAIL';row.safeCode=/^[A-Z_]+$/.test(e.message)?e.message:'BROWSER_CHECK_FAILED';}finally{await c.end();save()}
}
