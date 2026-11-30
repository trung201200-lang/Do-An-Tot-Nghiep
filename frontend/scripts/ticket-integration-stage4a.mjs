// Real Edge website acceptance. No Fetch interception, API fixtures or identity injection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label,timeout=15000){const start=Date.now();while(Date.now()-start<timeout){if(await test())return;await delay(80);}throw Object.assign(new Error(label),{code:label});}
async function connect(url){
  const ws=new WebSocket(url),pending=new Map();let id=0;const listeners=[];
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.id){const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);data.error?p.reject(Object.assign(new Error('CDP'),{code:'CDP_ERROR'})):p.resolve(data.result);}else for(const listener of listeners)listener(data);});
  return {ws,listeners,send:(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Object.assign(new Error('CDP timeout'),{code:'CDP_TIMEOUT'}));},15000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}));})};
}
export async function runAcceptance({origin,accounts,pool,artifacts,checkpoint,report,save}){
  const executable=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
  assert.ok(executable);
  const profile=path.join(artifacts,'browser-profile');fs.mkdirSync(profile,{recursive:true});
  const browser=spawn(executable,['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--window-size=1440,1000','about:blank'],{windowsHide:true,stdio:'ignore'});
  const pages={},contexts=[];let control,port,exceptions=0,externalRequests=0;
  const requestStatuses=[];
  async function makePage(key){
    const context=(await control.send('Target.createBrowserContext')).browserContextId;contexts.push(context);
    const target=(await control.send('Target.createTarget',{url:'about:blank',browserContextId:context})).targetId;
    let metadata;await until(async()=>{metadata=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t=>t.id===target);return metadata;},'PAGE_TARGET_UNAVAILABLE');
    const channel=await connect(metadata.webSocketDebuggerUrl),feedbackRequests=[];
    channel.listeners.push(data=>{
      if(data.method==='Runtime.exceptionThrown')exceptions++;
      if(data.method==='Network.requestWillBeSent'){
        const req=data.params.request;if(!req.url.startsWith(origin)&&!req.url.startsWith('about:')&&!req.url.startsWith('data:'))externalRequests++;
        const pathname=new URL(req.url).pathname;
        if(req.method==='POST'&&/^\/api\/tickets\/\d+\/(confirm|rework|admin-rework)$/.test(pathname)){
          // Ephemeral idempotency receipt only. Never retain auth/login headers or token.
          feedbackRequests.push({path:pathname.slice(4),body:JSON.parse(req.postData),key:Object.entries(req.headers).find(([k])=>k.toLowerCase()==='idempotency-key')?.[1]});
        }
      }
      if(data.method==='Network.responseReceived'){
        const r=data.params.response,url=new URL(r.url);if(url.origin===origin&&url.pathname.startsWith('/api/'))requestStatuses.push({role:accounts[key].role,path:url.pathname,status:r.status});
      }
    });
    const evaluate=async expression=>{const r=await channel.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Object.assign(new Error('Browser script'),{code:'BROWSER_SCRIPT_FAILED'});return r.result.value;};
    const visibleSelector=selector=>`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden')`;
    const p={...channel,evaluate,feedbackRequests,key,
      exists:selector=>evaluate(`!!(${visibleSelector(selector)})`),
      wait:selector=>until(()=>p.exists(selector),'ELEMENT_UNAVAILABLE'),
      click:async selector=>{await p.wait(selector);await evaluate(`(()=>{const e=${visibleSelector(selector)};if(e.disabled)throw new Error();e.scrollIntoView({block:'center'});e.focus();e.click();})()`);},
      button:async text=>{await evaluate(`(()=>{const e=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}&&b.getClientRects().length);if(!e||e.disabled)throw new Error();e.scrollIntoView({block:'center'});e.focus();e.click();})()`);},
      fill:(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`),
      select:(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event('change',{bubbles:true}));})()`),
      api:(method,route,body,key)=>evaluate(`(async()=>{const r=await fetch('/api'+${JSON.stringify(route)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json',Authorization:'Bearer '+sessionStorage.getItem('it_support_token'),${key?`'Idempotency-Key':${JSON.stringify(key)}`:''}},${body===undefined?'':`body:JSON.stringify(${JSON.stringify(body)}),`} });return {status:r.status,body:await r.json()};})()`),
      nav:async text=>{if(await p.exists('[aria-label="Mở menu"]'))await p.click('[aria-label="Mở menu"]');await evaluate(`Array.from(document.querySelectorAll('.sidebar__nav button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);},
      settled:()=>until(()=>evaluate("!document.querySelector('.tickets .loading-state')"),'TICKET_REQUEST_PENDING'),
      status:value=>until(()=>evaluate(`!!document.querySelector('.ticket-detail__summary .ui-badge--status-${value}')&&!document.querySelector('.tickets .loading-state')`),'STATUS_NOT_REFRESHED'),
      resize:width=>channel.send('Emulation.setDeviceMetricsOverride',{width,height:width<500?844:1000,mobile:width<500,deviceScaleFactor:1}),
      overflow:async()=>assert.equal(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),true),
      network:options=>channel.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1,...options}),
    };
    p.open=async t=>{await p.nav('Tổng quan');await p.wait('.dashboard');await p.nav('Yêu cầu hỗ trợ');await p.wait('[data-open-ticket="'+t.id+'"]');await p.click('[data-open-ticket="'+t.id+'"]');await p.wait('.ticket-detail');await p.settled();};
    await channel.send('Runtime.enable');await channel.send('Page.enable');await channel.send('Network.enable');await p.resize(1440);
    await channel.send('Page.navigate',{url:origin});await p.wait('#email');
    await p.fill('#email',accounts[key].email);await p.fill('#password',accounts[key].password);await p.click('.login-submit');await p.wait('.app-shell');
    await until(()=>evaluate("!!document.querySelector('.dashboard')&&!document.querySelector('.dashboard [data-source-status=loading]')"),'DASHBOARD_PENDING');
    const me=await p.api('GET','/auth/me');assert.equal(me.status,200);assert.equal(me.body.user.id,accounts[key].id);assert.equal(me.body.user.role,accounts[key].role);
    pages[key]=p;return p;
  }
  const state=async t=>{
    const [[ticket]]=await pool.execute('SELECT * FROM tickets WHERE id=?',[t.id]);
    const result={ticket};for(const table of ['ticket_history','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications'])result[table]=(await pool.execute('SELECT * FROM '+table+' WHERE ticket_id=? ORDER BY id',[t.id]))[0];return result;
  };
  async function verify(p,t,status,versions){
    const saved=await state(t),r=await p.api('GET','/tickets/'+t.id);assert.equal(r.status,200);assert.equal(saved.ticket.status,status);assert.equal(r.body.ticket.status,status);
    assert.equal(r.body.ticket.solution,saved.ticket.solution);assert.equal(r.body.ticket.assigned_to,saved.ticket.assigned_to);assert.equal(r.body.ticket.priority,saved.ticket.priority);
    if(versions!==undefined)assert.equal(saved.ticket_solutions.length,versions);
    const internal=new Set([...saved.ticket_feedback.filter(f=>f.type==='ADMIN_REWORK').map(f=>f.history_id),...saved.ticket_assignments.map(a=>a.history_id)]);
    const expected=accounts[p.key].role==='EMPLOYEE'?saved.ticket_history.filter(h=>!internal.has(h.id)):saved.ticket_history;
    assert.deepEqual(r.body.ticket.history.map(h=>h.id),expected.map(h=>h.id));
    assert.ok(r.body.ticket.history.every(h=>h.created_at&&h.actor_name));
    assert.equal(await p.evaluate("document.querySelectorAll('.ticket-timeline li').length"),expected.length);
    t.status=status;t.solutionVersions=saved.ticket_solutions.length;t.historyRows=saved.ticket_history.length;t.assignee=saved.ticket.assigned_to;save();return saved;
  }
  async function create(scenario){
    const p=pages.employee;await p.nav('Tổng quan');await p.nav('Yêu cầu hỗ trợ');await p.wait('#ticket-search');await p.button('Tạo yêu cầu');await p.wait('#ticket-title');
    const title=`[NGHIEM-THU-4A-${scenario}] Sự cố Wi-Fi văn phòng`;
    await p.fill('#ticket-title',title);await p.fill('#ticket-description','Dữ liệu nghiệm thu riêng. Kiểm tra kết nối Wi-Fi và hướng xử lý của IT.');
    await p.button('Gửi yêu cầu');await p.wait('.ticket-detail');await p.status('NEW');
    const [rows]=await pool.execute('SELECT id,code FROM tickets WHERE title=? AND created_by=?',[title,accounts.employee.id]);assert.equal(rows.length,1);
    const t={scenario,...rows[0]};report.tickets.push(t);const saved=await verify(p,t,'NEW',0);assert.equal(saved.ticket.priority,'LOW');assert.equal(saved.ticket.assigned_to,null);return t;
  }
  async function assign(t,key){const p=pages.admin;await p.open(t);await p.wait('#ticket-assignee');const before=await state(t);await p.select('#ticket-assignee',accounts[key].id);await p.button('Xác nhận phân công');await p.wait('dialog[open]');await p.button('Đồng ý phân công');await until(async()=>{const r=await state(t);return r.ticket.assigned_to===accounts[key].id;},'ASSIGNMENT_NOT_SAVED');await p.settled();const after=await state(t);for(const k of ['status','solution','priority'])assert.equal(after.ticket[k],before.ticket[k]);return after;}
  async function start(t,key='itA'){const p=pages[key];await p.open(t);await p.button('Tiếp nhận');await p.status('RECEIVED');await verify(p,t,'RECEIVED',0);await p.button('Bắt đầu xử lý');await p.status('IN_PROGRESS');await verify(p,t,'IN_PROGRESS',0);}
  async function resolve(t,version,key='itA'){const p=pages[key];await p.open(t);await p.wait('#ticket-solution');await p.fill('#ticket-solution',`Giải pháp nghiệm thu ${t.scenario}, phiên bản ${version}: kiểm tra cấu hình và kết nối, sau đó kiểm tra lại hoạt động.`);await p.button('Đánh dấu đã giải quyết');await p.status('RESOLVED');return verify(p,t,'RESOLVED',version);}
  async function confirm(t){const p=pages.employee;await p.open(t);assert.equal(await p.exists('.ticket-feedback'),true);await p.button('Đã khắc phục');await p.wait('dialog[open]');await p.button('Xác nhận hoàn tất');await p.status('CLOSED');return verify(p,t,'CLOSED');}
  async function dashboard(p){
    await p.nav('Tổng quan');await p.wait('.dashboard');await until(()=>p.evaluate("!document.querySelector('.dashboard [data-source-status=loading]')"),'DASHBOARD_PENDING');
    await p.button('Làm mới tổng quan');
    const employee=accounts[p.key].role==='EMPLOYEE';const [rows]=await pool.execute('SELECT id,status,assigned_to FROM tickets'+(employee?' WHERE created_by=?':''),employee?[accounts.employee.id]:[]);
    const counts=Object.fromEntries(['NEW','RECEIVED','IN_PROGRESS','RESOLVED','CLOSED'].map(s=>[s,rows.filter(t=>t.status===s).length]));
    await until(()=>p.evaluate(`JSON.stringify(Object.fromEntries(Array.from(document.querySelectorAll('.dashboard-statuses [data-distribution]')).map(e=>[e.dataset.distribution,Number(e.querySelector('strong').textContent)])))===${JSON.stringify(JSON.stringify(counts))}`),'DASHBOARD_COUNT_MISMATCH');
    assert.equal(await p.exists('.dashboard-source-error'),false);
    const metric=async key=>p.evaluate(`Number(document.querySelector('[data-metric="${key}"] .dashboard-metric-value').textContent)`);
    if(accounts[p.key].role==='IT'){assert.equal(await metric('assigned'),rows.filter(t=>t.assigned_to===accounts[p.key].id).length);assert.equal(await metric('in-progress'),rows.filter(t=>t.assigned_to===accounts[p.key].id&&t.status==='IN_PROGRESS').length);}
    else assert.equal(await metric('total'),rows.length);
  }
  async function screenshot(p,name){const shot=await p.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(artifacts,name+'.png'),Buffer.from(shot.data,'base64'));}
  const expect=async(p,method,route,body,status,key)=>{const r=await p.api(method,route,body,key);assert.equal(r.status,status);return r.body;};
  try{
    await until(()=>fs.existsSync(path.join(profile,'DevToolsActivePort')),'BROWSER_START_FAILED');
    const lines=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/);port=Number(lines[0]);control=await connect(`ws://127.0.0.1:${port}${lines[1]}`);
    await checkpoint('Real website login: EMPLOYEE, IT A, IT B, ADMIN with bcrypt/JWT/auth middleware',async()=>{for(const key of Object.keys(accounts))await makePage(key);});
    const {employee,itA,itB,admin}=pages;
    await checkpoint('E: real 401/403/400 and employee ownership checks, no successful unauthorized write',async()=>{
      assert.equal((await employee.evaluate("fetch('/api/tickets').then(r=>r.status)")),401);
      await expect(employee,'GET','/tickets/149',undefined,403);await expect(employee,'GET','/notifications',undefined,403);
      await expect(employee,'GET','/tickets/assignees',undefined,403);await expect(itA,'GET','/tickets/assignees',undefined,403);
      await expect(employee,'POST','/tickets',{title:'',description:''},400);
      await employee.nav('Yêu cầu hỗ trợ');await employee.wait('#ticket-search');await employee.button('Tạo yêu cầu');await employee.button('Gửi yêu cầu');await employee.wait('#ticket-title-error');await employee.wait('#ticket-description-error');await employee.button('Hủy');
    });
    let a,b,c,d;
    await checkpoint('A1: EMPLOYEE creates exactly one NEW/LOW/unassigned Ticket through website',async()=>{a=await create('A');});
    await checkpoint('A2: ADMIN assigns IT A; IT B cannot accept assigned NEW; no state/solution/priority changes',async()=>{await assign(a,'itA');await expect(itB,'PATCH','/tickets/'+a.id+'/accept',{},403);});
    await checkpoint('A3: assigned IT accepts, starts and submits solution version 1; timeline matches MySQL',async()=>{await start(a);await resolve(a,1);});
    await checkpoint('A4: EMPLOYEE reads solution and confirms; Ticket closes directly',async()=>{await confirm(a);assert.equal(await employee.exists('.ticket-feedback'),false);});
    await checkpoint('E: CLOSED rejects new confirmation, same-key retry only acknowledges saved receipt',async()=>{
      const receipt=employee.feedbackRequests.find(r=>r.path==='/tickets/'+a.id+'/confirm');assert.ok(receipt?.key);const before=await state(a);
      const replay=await expect(employee,'POST',receipt.path,receipt.body,200,receipt.key);assert.equal(replay.replayed,true);
      await expect(employee,'POST',receipt.path,receipt.body,409,randomUUID());assert.deepEqual(await state(a),before);
    });
    await checkpoint('B1: EMPLOYEE creates B; ADMIN assigns; IT A resolves first version',async()=>{b=await create('B');await assign(b,'itA');await start(b);await resolve(b,1);await admin.open(b);});
    await checkpoint('B2: EMPLOYEE rework preserves priority/assignee/solution; retry does not duplicate events',async()=>{
      const before=await state(b);await employee.open(b);await employee.button('Vẫn còn lỗi');await employee.wait('#ticket-rework-reason');await employee.fill('#ticket-rework-reason','Vẫn mất kết nối sau khi thử giải pháp lần đầu.');
      for(const width of [390,320]){await employee.resize(width);await employee.overflow();await employee.button('Gửi phản hồi');await employee.wait('dialog[open]');await employee.overflow();assert.equal(await employee.evaluate("document.activeElement.textContent.trim()"),'Hủy');await screenshot(employee,'employee-rework-dialog-'+width);await employee.button('Hủy');}
      assert.deepEqual(await state(b),before);await employee.resize(1440);
      await employee.button('Gửi phản hồi');await employee.wait('dialog[open]');await employee.button('Xác nhận gửi phản hồi');await employee.status('IN_PROGRESS');
      const after=await verify(employee,b,'IN_PROGRESS',1);for(const k of ['priority','assigned_to','solution'])assert.equal(after.ticket[k],before.ticket[k]);
      const [admins]=await pool.query("SELECT id FROM users WHERE role='ADMIN' AND status='ACTIVE'");
      const notices=after.ticket_notifications.filter(n=>n.type==='EMPLOYEE_REWORK');assert.deepEqual(notices.map(n=>n.recipient_id).sort((x,y)=>x-y),[accounts.itA.id,...admins.map(x=>x.id)].sort((x,y)=>x-y));
      const receipt=employee.feedbackRequests.find(r=>r.path==='/tickets/'+b.id+'/rework');assert.ok(receipt?.key);
      assert.equal((await expect(employee,'POST',receipt.path,receipt.body,200,receipt.key)).replayed,true);assert.deepEqual(await state(b),after);
    });
    await checkpoint('B3: real polling delivers notifications; read ownership and navigation work',async()=>{
      const saved=await state(b),notice=saved.ticket_notifications.find(n=>n.type==='EMPLOYEE_REWORK'&&n.recipient_id===accounts.itA.id);
      const start=Date.now();await itA.click('.notifications > button');
      await until(()=>itA.exists('[data-notification-id="'+notice.id+'"]'),'POLL_NOTIFICATION_MISSING',40000);report.notificationPollingWaitMs=Date.now()-start;
      await expect(itB,'PATCH','/notifications/'+notice.id+'/read',{},404);
      await itA.click('[data-notification-id="'+notice.id+'"]');await itA.wait('.ticket-detail');await itA.status('IN_PROGRESS');
      assert.equal(await itA.evaluate(`document.querySelector('.ticket-page__heading h2').textContent.includes(${JSON.stringify(b.code)})`),true);
      assert.ok((await state(b)).ticket_notifications.find(n=>n.id===notice.id).read_at);
      const adminNotices=await expect(admin,'GET','/notifications',undefined,200);assert.ok(adminNotices.notifications.some(n=>n.ticket_id===b.id&&n.type==='EMPLOYEE_REWORK'));
    });
    await checkpoint('B4: IT/ADMIN list and Dashboard put returned Ticket first without changing priority',async()=>{
      for(const p of [itA,admin]){await dashboard(p);assert.equal(await p.evaluate("Number(document.querySelector('.dashboard-ticket-list li').dataset.ticketId)"),b.id);await p.nav('Yêu cầu hỗ trợ');await p.wait('.ticket-table');assert.equal(await p.evaluate("Number(document.querySelector('.ticket-table [data-open-ticket]').dataset.openTicket)"),b.id);}
    });
    await checkpoint('B5/E: old solution request rejected; real 409 keeps ADMIN reason; new version preserves old solution',async()=>{
      await admin.open(b);
      const before=await state(b);await resolve(b,2);assert.equal((await state(b)).ticket_solutions[0].content,before.ticket_solutions[0].content);
      const old=employee.feedbackRequests.find(r=>r.path==='/tickets/'+b.id+'/rework');await expect(employee,'POST',old.path,old.body,409,old.key);
      // A genuine server-side stale conflict from a form: another session wins first.
      await admin.open(b);await employee.open(b);await employee.button('Đã khắc phục');await employee.wait('dialog[open]');await employee.button('Xác nhận hoàn tất');await employee.status('CLOSED');
      await admin.fill('#ticket-admin-reason','Lý do chưa gửi khi chủ yêu cầu đã xác nhận.');await admin.button('Yêu cầu xử lý lại');await admin.wait('dialog[open]');await admin.button('Gửi yêu cầu xử lý lại');await admin.wait('.tickets [role="alert"]');await admin.settled();
      assert.equal(await admin.evaluate("document.querySelector('#ticket-admin-reason').value"),'Lý do chưa gửi khi chủ yêu cầu đã xác nhận.');assert.equal(await admin.evaluate("document.querySelector('#ticket-admin-reason').disabled"),true);
      assert.ok(requestStatuses.some(r=>r.path==='/api/tickets/'+b.id+'/admin-rework'&&r.status===409));await verify(employee,b,'CLOSED',2);
    });
    await checkpoint('C1: create/assign/process C and submit initial IT solution',async()=>{c=await create('C');await assign(c,'itA');await start(c);await resolve(c,1);});
    const internal='NOI_BO_ADMIN_4A: cần kiểm tra thêm cách khắc phục trước khi hoàn tất.';
    await checkpoint('C2/E: real network disconnect preserves ADMIN reason; retry performs one rework',async()=>{
      await admin.open(c);await admin.fill('#ticket-admin-reason',internal);const before=await state(c);
      for(const width of [390,320]){await admin.resize(width);await admin.overflow();await admin.button('Yêu cầu xử lý lại');await admin.wait('dialog[open]');await admin.overflow();assert.equal(await admin.evaluate("document.activeElement.textContent.trim()"),'Hủy');await screenshot(admin,'admin-rework-dialog-'+width);await admin.button('Hủy');}
      assert.deepEqual(await state(c),before);await admin.resize(1440);
      await admin.network({offline:true});await admin.button('Yêu cầu xử lý lại');await admin.wait('dialog[open]');await admin.button('Gửi yêu cầu xử lý lại');await admin.wait('.tickets [role="alert"]');await admin.settled();
      assert.equal(await admin.evaluate("document.querySelector('#ticket-admin-reason').value"),internal);assert.deepEqual(await state(c),before);
      await admin.network({offline:false});await admin.button('Yêu cầu xử lý lại');await admin.wait('dialog[open]');await admin.button('Gửi yêu cầu xử lý lại');await admin.status('IN_PROGRESS');
      const after=await verify(admin,c,'IN_PROGRESS',1);for(const k of ['priority','assigned_to','solution'])assert.equal(after.ticket[k],before.ticket[k]);
      const notices=after.ticket_notifications.filter(n=>n.type==='ADMIN_REWORK');assert.equal(notices.length,1);assert.equal(notices[0].recipient_id,accounts.itA.id);
      assert.equal(await admin.evaluate(`document.querySelector('.ticket-solutions').textContent.includes(${JSON.stringify(internal)})`),true);
      const real=await expect(itA,'GET','/notifications',undefined,200);assert.ok(real.notifications.some(n=>n.ticket_id===c.id&&n.type==='ADMIN_REWORK'));
    });
    await checkpoint('C3/E: EMPLOYEE UI/list/detail contain no ADMIN reason, review event or private metadata',async()=>{
      await employee.open(c);await employee.status('IN_PROGRESS');
      assert.equal(await employee.evaluate(`document.querySelector('.ticket-detail').textContent.includes(${JSON.stringify(internal)})`),false);
      assert.equal(await employee.exists('.ticket-solutions,.ticket-administration,.notifications'),false);
      const detail=await expect(employee,'GET','/tickets/'+c.id,undefined,200),list=await expect(employee,'GET','/tickets',undefined,200);
      for(const dto of [detail,list]){assert.equal(JSON.stringify(dto).includes(internal),false);assert.equal(JSON.stringify(dto).includes('ADMIN_REWORK'),false);}
      assert.equal(detail.ticket.needs_rework,false);assert.equal(detail.ticket.rework_requested_at,null);assert.equal(Object.hasOwn(detail.ticket,'solutions'),false);
      await verify(employee,c,'IN_PROGRESS',1);
    });
    await checkpoint('C4: second IT version keeps first; EMPLOYEE confirms and closes',async()=>{await resolve(c,2);await confirm(c);});
    await checkpoint('D1: create D, assign IT A, resolve and receive employee rework',async()=>{
      d=await create('D');await assign(d,'itA');await admin.select('#ticket-priority','MEDIUM');await admin.button('Lưu độ ưu tiên');await admin.settled();
      await start(d);await resolve(d,1);await employee.open(d);await employee.button('Vẫn còn lỗi');await employee.wait('#ticket-rework-reason');await employee.fill('#ticket-rework-reason','Cần tiếp tục hỗ trợ với nhân viên phụ trách mới.');await employee.button('Gửi phản hồi');await employee.wait('dialog[open]');await employee.button('Xác nhận gửi phản hồi');await employee.status('IN_PROGRESS');
    });
    await checkpoint('D2/E: handoff to IT B keeps solution/priority; old IT and ADMIN cannot write solution',async()=>{
      const before=await state(d);await assign(d,'itB');const after=await state(d);assert.equal(after.ticket.priority,'MEDIUM');assert.equal(after.ticket.solution,before.ticket.solution);assert.equal(after.ticket_solutions[0].content,before.ticket_solutions[0].content);
      await expect(itA,'PATCH','/tickets/'+d.id+'/status',{status:'RESOLVED',solution:'Rejected former assignee write.'},403);
      await expect(admin,'PATCH','/tickets/'+d.id+'/status',{status:'RESOLVED',solution:'Rejected admin write.'},403);
      await expect(admin,'PATCH','/tickets/'+d.id+'/status',{status:'CLOSED'},409);
      assert.deepEqual(await state(d),after);assert.equal(after.ticket_assignments.length,2);assert.ok(after.ticket_notifications.some(n=>n.type==='ASSIGNMENT'&&n.recipient_id===accounts.itB.id));
      await itA.open(d);assert.equal(await itA.exists('#ticket-solution'),false);
    });
    await checkpoint('D3: IT B continues valid workflow, authors version 2, owner closes',async()=>{await resolve(d,2,'itB');assert.equal((await state(d)).ticket_solutions.at(-1).author_id,accounts.itB.id);await confirm(d);});
    await checkpoint('Real Dashboard counts and role menus agree with MySQL for all four sessions',async()=>{
      for(const p of Object.values(pages)){await dashboard(p);assert.equal(await p.evaluate("Array.from(document.querySelectorAll('.sidebar__nav button')).some(b=>b.textContent.trim()==='Quản lý người dùng')"),p.key==='admin');}
    });
    await checkpoint('Real website desktop/390/320: Ticket, versions, notifications, Dashboard, keyboard/focus',async()=>{
      for(const p of [employee,itA,admin]){
        for(const width of [1440,390,320]){
          await p.resize(width);await p.open(d);await p.overflow();
          assert.equal(await p.evaluate("document.activeElement.matches('.ticket-page__heading h2')"),true);
          await screenshot(p,p.key+'-detail-'+width);
          if(p.key!=='employee'){await p.click('.notifications > button');await p.wait('#notification-panel');await p.overflow();await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await until(()=>p.evaluate("!document.querySelector('#notification-panel')"),'ESCAPE_FAILED');assert.equal(await p.evaluate("document.activeElement.matches('.notifications > button')"),true);}
          await dashboard(p);await p.overflow();await p.nav('Yêu cầu hỗ trợ');await p.wait('#ticket-search');await p.fill('#ticket-search','NGHIEM-THU-4A');await p.overflow();
        }
        await p.resize(1440);
      }
    });
    await checkpoint('Real slow-network loading, session reload and logout clear privileges',async()=>{
      await employee.network({latency:700});await employee.nav('Tổng quan');await employee.wait('.dashboard .loading-state');await employee.network({latency:0});await dashboard(employee);
      await employee.send('Page.reload');await employee.wait('.app-shell');assert.equal((await employee.api('GET','/auth/me')).body.user.id,accounts.employee.id);
      for(const p of Object.values(pages)){if(await p.exists('[aria-label="Mở menu"]'))await p.click('[aria-label="Mở menu"]');await p.click('[aria-label="Đăng xuất"]');await p.wait('.login-page');assert.equal(await p.evaluate("sessionStorage.getItem('it_support_token')===null"),true);}
    });
    await checkpoint('No browser exceptions, external API calls or extra Ticket creation',async()=>{
      assert.equal(exceptions,0);assert.equal(externalRequests,0);
      const [[count]]=await pool.execute('SELECT COUNT(*) AS n FROM tickets WHERE created_by=?',[accounts.employee.id]);assert.equal(count.n,4);
      for(const t of report.tickets){const s=await state(t);assert.equal(s.ticket.status,'CLOSED');t.historyRows=s.ticket_history.length;t.solutionVersions=s.ticket_solutions.length;t.notificationRows=s.ticket_notifications.length;}
      report.httpStatuses=[...new Set(requestStatuses.map(r=>r.status))].sort();report.realLoginCount=4;report.apiMocked=false;report.identityInjected=false;
    });
  }finally{
    for(const p of Object.values(pages)){await p.network({offline:false}).catch(()=>{});await p.evaluate('sessionStorage.clear()').catch(()=>{});p.ws.close();}
    for(const context of contexts)await control?.send('Target.disposeBrowserContext',{browserContextId:context}).catch(()=>{});
    await control?.send('Browser.close').catch(()=>{});control?.ws.close();browser.kill();
  }
}
