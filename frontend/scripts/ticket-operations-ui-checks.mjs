// Browser fixtures only. All requests are intercepted; no database or real auth.
export function createOperationsFixture(user, tickets) {
  const fixture = { tickets, calls:[], notices:[], notificationsStatus:200, readStatus:200, assignmentStatus:200, assigneesStatus:200, wait:0 };
  fixture.reset = () => {
    tickets.reset(); fixture.calls=[];
    Object.assign(tickets.rows[0], {status:'RESOLVED',assigned_to:22,assignee_name:'IT thứ nhất',solution:'Giải pháp nguyên bản.',current_resolution:{id:501,version:1,content:'Giải pháp nguyên bản.'},solutions:[
      {id:501,version:1,content:'Giải pháp nguyên bản.',source:'IT_SUBMISSION',author_name:'IT thứ nhất',authored_at:'2026-11-02T09:00:00Z'},
      {id:500,version:0,content:'Giải pháp cũ.',source:'LEGACY_SNAPSHOT',author_name:null,authored_at:null,recorded_at:'2026-11-02T08:00:00Z'}
    ]});
    fixture.notices=[{id:901,ticket_id:101,ticket_code:'TKT-000101',ticket_title:'Không kết nối được Wi-Fi',type:'EMPLOYEE_REWORK',created_at:'2026-11-02T09:00:00Z',read_at:null}];
    fixture.notificationsStatus=200;fixture.readStatus=200;fixture.assignmentStatus=200;fixture.assigneesStatus=200;fixture.wait=0;
  };
  fixture.reset();
  fixture.handle = async (route,request) => {
    const {method}=request, input=request.postData?JSON.parse(request.postData):undefined;
    const key=Object.entries(request.headers||{}).find(([name])=>name.toLowerCase()==='idempotency-key')?.[1];
    fixture.calls.push({route,method,input,key});
    const fail=status=>({status,body:{message:'Lỗi giả lập trong kiểm thử giao diện.'}});
    if(route==='/notifications')return fixture.notificationsStatus!==200?fail(fixture.notificationsStatus):{status:200,body:{notifications:fixture.notices,unreadCount:fixture.notices.filter(n=>!n.read_at).length,nextCursor:null}};
    if(/^\/notifications\/\d+\/read$/.test(route)){
      if(fixture.readStatus!==200)return fail(fixture.readStatus);
      const notice=fixture.notices.find(n=>n.id===Number(route.split('/')[2]));
      if(!notice)return fail(404);notice.read_at='2026-11-02T10:00:00Z';return {status:200,body:{success:true,notification:notice}};
    }
    if(route==='/tickets/assignees')return fixture.assigneesStatus!==200?fail(fixture.assigneesStatus):{status:200,body:{assignees:[{id:22,name:'IT thứ nhất',email:'first@example.invalid'},{id:33,name:'IT thứ hai',email:'second@example.invalid'}]}};
    if(/\/(assignment|admin-rework)$/.test(route)){
      if(fixture.wait)await new Promise(resolve=>setTimeout(resolve,fixture.wait));
      if(fixture.assignmentStatus!==200)return fail(fixture.assignmentStatus);
      if(user().role!=='ADMIN')return fail(403);
      const ticket=tickets.rows.find(t=>t.id===Number(route.split('/')[2]));
      if(!ticket||ticket.status==='CLOSED')return fail(409);
      if(route.endsWith('/assignment')){
        if(input.expectedAssigneeId!==ticket.assigned_to)return fail(409);
        ticket.history=[...ticket.history,{id:801,assignment_id:701,previous_assignee:ticket.assignee_name,new_assignee:'IT thứ hai',actor_name:user().name,old_status:ticket.status,new_status:ticket.status,created_at:'2026-11-02T10:00:00Z'}];
        ticket.assigned_to=input.assigneeId;ticket.assignee_name='IT thứ hai';
      }else{
        if(ticket.status!=='RESOLVED'||input.solutionId!==ticket.current_resolution.id||!input.reason?.trim())return fail(409);
        ticket.status='IN_PROGRESS';ticket.needs_rework=true;ticket.rework_requested_at='2026-11-03T10:00:00Z';
        Object.assign(ticket.solutions[0],{feedback_type:'ADMIN_REWORK',feedback_reason:input.reason,feedback_author:user().name,feedback_at:ticket.rework_requested_at});
        ticket.history=[...ticket.history,{id:802,old_status:'RESOLVED',new_status:'IN_PROGRESS',actor_name:user().name,created_at:ticket.rework_requested_at,feedback_type:'ADMIN_REWORK',feedback_reason:input.reason}];
      }
      return {status:200,body:{success:true,replayed:false}};
    }
    const result=await tickets.handle(route,request);
    // Shape the public DTO as the real backend does. Privacy is separately
    // checked through actual routes/models against the isolated MySQL database.
    if(user().role==='EMPLOYEE'&&result.body.ticket){
      const ticket=structuredClone(result.body.ticket);delete ticket.solutions;
      ticket.history=ticket.history.filter(h=>h.feedback_type!=='ADMIN_REWORK'&&!h.assignment_id);
      ticket.needs_rework=false;ticket.rework_requested_at=null;result.body.ticket=ticket;
    }
    return result;
  };
  return fixture;
}

export async function runOperationsChecks(ctx){
  const {assert,check,evaluate,waitFor,until,click,fill,nav,login,send,noOverflow,screenshot,fixture,setRole}=ctx;
  const button=text=>evaluate(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}&&b.getClientRects().length);b?.focus();b?.click();})()`);
  const has=text=>evaluate(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===${JSON.stringify(text)}&&b.getClientRects().length)`);
  const settled=()=>until(()=>evaluate("!document.querySelector('.tickets .loading-state')"),'Ticket loading pending');
  const open=async()=>{await nav('Yêu cầu hỗ trợ');await waitFor('.ticket-table');await click('.ticket-table [data-open-ticket="101"]');await waitFor('.ticket-detail');await settled();};
  const select=async value=>evaluate(`(()=>{const el=document.getElementById('ticket-assignee');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const writes=()=>fixture.calls.filter(c=>/\/(assignment|admin-rework)$/.test(c.route));
  const logout=async()=>{await click('[aria-label="Đăng xuất"]');await waitFor('.login-page');};
  setRole('ADMIN');await login();await open();
  await check('ADMIN versions show author/time and honest legacy attribution',async()=>{
    await waitFor('.ticket-solutions');await waitFor('#ticket-assignee');
    const text=await evaluate("document.querySelector('.ticket-solutions').textContent");
    assert.ok(text.includes('IT thứ nhất'));assert.ok(text.includes('Giải pháp cũ.'));assert.ok(text.includes('Chưa xác định tác giả và thời gian viết.'));
    assert.equal(await evaluate("!!document.querySelector('#ticket-solution')"),false);assert.equal(await has('Tiếp nhận'),false);
  });
  await check('Assignment requires confirmation; cancellation restores focus without write',async()=>{
    await select('33');const before=writes().length;await button('Xác nhận phân công');await waitFor('dialog[open]');await button('Hủy');
    assert.equal(writes().length,before);await until(()=>evaluate("document.activeElement.textContent.trim()==='Xác nhận phân công'"),'Assignment focus not restored');
  });
  await check('Assignment error retains selected IT; success preserves status/solution/priority',async()=>{
    const row=fixture.tickets.rows[0],saved=[row.status,row.solution,row.priority];fixture.assignmentStatus=503;
    await button('Xác nhận phân công');await waitFor('dialog[open]');await button('Đồng ý phân công');await waitFor('.tickets [role="alert"]');await settled();
    assert.equal(await evaluate("document.querySelector('#ticket-assignee').value"),'33');
    fixture.assignmentStatus=200;fixture.wait=500;const before=writes().length;
    await button('Xác nhận phân công');await waitFor('dialog[open]');
    await evaluate("(()=>{const b=Array.from(document.querySelectorAll('dialog button')).find(b=>b.textContent==='Đồng ý phân công');b.click();b.click();})()");
    await waitFor('.tickets .loading-state');await settled();fixture.wait=0;
    assert.equal(writes().length,before+1);assert.deepEqual(writes().at(-1).input,{assigneeId:33,expectedAssigneeId:22});assert.ok(writes().at(-1).key);
    assert.deepEqual([row.status,row.solution,row.priority],saved);assert.equal(row.assigned_to,33);
    assert.equal(await evaluate("document.querySelector('.ticket-timeline').textContent.includes('IT thứ hai')"),true);
  });
  await check('ADMIN rework requires reason, keeps solution and renders internal text safely',async()=>{
    const before=writes().length;await button('Yêu cầu xử lý lại');await waitFor('#ticket-admin-error');assert.equal(writes().length,before);
    assert.equal(await evaluate('document.activeElement.id'),'ticket-admin-reason');
    const reason='<img src=x onerror="window.__operationsXss=1"> Lý do nội bộ kiểm thử.';
    await fill('#ticket-admin-reason',reason);await button('Yêu cầu xử lý lại');await waitFor('dialog[open]');await button('Gửi yêu cầu xử lý lại');await settled();
    await until(()=>evaluate("!!document.querySelector('.ticket-detail__summary .ui-badge--status-IN_PROGRESS')"),'Rework status not updated');
    assert.equal(await evaluate("document.querySelectorAll('.ticket-progress [aria-current=step]').length"),1);
    assert.equal(await evaluate("document.querySelector('.ticket-progress [aria-current=step]').textContent.includes('Đang xử lý')"),true);
    assert.equal(await evaluate("document.querySelector('.ticket-next-step').textContent.includes('xử lý lại')"),true);
    assert.deepEqual(writes().at(-1).input,{solutionId:501,reason});assert.equal(fixture.tickets.rows[0].solution,'Giải pháp nguyên bản.');
    assert.equal(await evaluate("document.querySelector('.ticket-solutions').textContent.includes('<img src=x')"),true);
    assert.equal(await evaluate("document.querySelector('.ticket-timeline').textContent.includes('Lý do xử lý lại nội bộ: <img')"),true);
    assert.equal(await evaluate("!!window.__operationsXss||!!document.querySelector('.ticket-solutions img')"),false);
    assert.equal(await has('Đóng Ticket'),false);
  });
  await check('Returned Ticket sorting is consistent in list and Dashboard, without priority changes',async()=>{
    const rows=fixture.tickets.rows;
    Object.assign(rows[2],{status:'IN_PROGRESS',needs_rework:true,rework_requested_at:'2026-11-04T10:00:00Z',created_at:'2026-01-01T08:00:00Z',assigned_to:11});
    Object.assign(rows[3],{status:'CLOSED',needs_rework:true,created_at:'2026-12-01T08:00:00Z'});
    await nav('Tổng quan');await waitFor('.dashboard-ticket-list');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.dashboard-ticket-list li')).slice(0,2).map(e=>Number(e.dataset.ticketId))"),[103,101]);
    await nav('Yêu cầu hỗ trợ');await waitFor('.ticket-table');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.ticket-table [data-open-ticket]')).slice(0,2).map(e=>Number(e.dataset.openTicket))"),[103,101]);
    await evaluate("Array.from(document.querySelectorAll('.ticket-quick-filters button')).find(b=>b.textContent.includes('Cần xử lý lại')).click()");
    await settled();assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.ticket-table [data-open-ticket]')).map(e=>Number(e.dataset.openTicket))"),[103,101]);
    assert.equal(rows[0].priority,'HIGH');assert.equal(rows[2].priority,'LOW');
  });
  await check('Notifications open correct Ticket, mark read and support Escape/focus',async()=>{
    await click('.notifications > button');await waitFor('#notification-panel');await waitFor('[data-notification-id="901"]');
    assert.equal(await evaluate("document.querySelector('#notification-panel').textContent.includes('Chưa đọc')"),true);
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await until(()=>evaluate("!document.querySelector('#notification-panel')"),'Notification panel not closed');
    assert.equal(await evaluate("document.activeElement.matches('.notifications > button')"),true);
    await click('.notifications > button');await click('[data-notification-id="901"]');await waitFor('.ticket-detail');await settled();
    assert.equal(await evaluate("document.querySelector('.ticket-detail').textContent.includes('TKT-000101')"),true);
    assert.equal(fixture.calls.filter(c=>c.route==='/notifications/901/read').length,1);assert.ok(fixture.notices[0].read_at);
  });
  await check('Notification loading failures and read errors do not look like empty data',async()=>{
    await click('.notifications > button');fixture.readStatus=403;await click('[data-notification-id="901"]');await waitFor('#notification-panel [role="alert"]');
    fixture.readStatus=200;fixture.notificationsStatus=503;await button('Làm mới');
    await until(()=>evaluate("!document.querySelector('#notification-panel .loading-state') && document.querySelector('#notification-panel [role=alert]')?.textContent.includes('Chưa tải được')"),'Notification fetch error missing');
    assert.equal(await evaluate("document.querySelector('#notification-panel').textContent.includes('Chưa có thông báo.')"),false);
    fixture.notificationsStatus=200;fixture.notices=[];await button('Làm mới');await until(()=>evaluate("document.querySelector('#notification-panel')?.textContent.includes('Chưa có thông báo.')"),'Notification empty state missing');
    await click('.notifications > button');
  });
  await check('ADMIN controls, versions and notification panel fit 390/320px',async()=>{
    fixture.tickets.rows[0].status='RESOLVED';await button('Làm mới chi tiết');await settled();await waitFor('#ticket-admin-reason');
    await fill('#ticket-admin-reason','Lý do dài '.repeat(350));
    for(const width of [390,320]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});await noOverflow();
      await button('Yêu cầu xử lý lại');await waitFor('dialog[open]');await noOverflow();await button('Hủy');
      await click('.notifications > button');await waitFor('#notification-panel');await noOverflow();await screenshot('operations-'+width);await click('.notifications > button');
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,mobile:false,deviceScaleFactor:1});
  });
  await check('409 conflict blocks mutations until fresh Ticket read',async()=>{
    fixture.assignmentStatus=409;await fill('#ticket-admin-reason','Xung đột giả lập');await button('Yêu cầu xử lý lại');await waitFor('dialog[open]');await button('Gửi yêu cầu xử lý lại');await settled();await waitFor('.tickets [role="alert"]');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.ticket-administration button')).filter(b=>b.type==='submit').every(b=>b.disabled)"),true);
    fixture.assignmentStatus=200;await button('Làm mới chi tiết');await settled();assert.equal(await evaluate("document.querySelector('#ticket-admin-reason').disabled"),false);
  });
  await check('EMPLOYEE has no notifications, ADMIN controls, internal review or solution history',async()=>{
    const prior=fixture.calls.length;fixture.tickets.rows[0].status='IN_PROGRESS';await logout();setRole('EMPLOYEE');await login();await open();
    assert.equal(await evaluate("!!document.querySelector('.notifications,.ticket-administration,.ticket-solutions')"),false);
    assert.equal(await evaluate("document.querySelector('.ticket-detail').textContent.includes('Lý do nội bộ kiểm thử')"),false);
    assert.equal(fixture.calls.slice(prior).some(c=>c.route.startsWith('/notifications')||c.route==='/tickets/assignees'),false);
  });
  await check('IT sees internal history but no ADMIN controls; assigned NEW acceptance enforced in UI',async()=>{
    await logout();setRole('IT');await login();await open();await waitFor('.ticket-solutions');
    assert.equal(await evaluate("!!document.querySelector('.ticket-administration')"),false);
    assert.equal(await evaluate("document.querySelector('.ticket-solutions').textContent.includes('Lý do nội bộ kiểm thử')"),true);
    fixture.tickets.rows[0].status='NEW';await button('Làm mới chi tiết');await settled();assert.equal(await has('Tiếp nhận'),false);
    fixture.tickets.rows[0].assigned_to=11;await button('Làm mới chi tiết');await settled();assert.equal(await has('Tiếp nhận'),true);
    await nav('Tổng quan');await waitFor('.dashboard-ticket-list');assert.equal(await evaluate("Number(document.querySelector('.dashboard-ticket-list li').dataset.ticketId)"),103);
  });
}
