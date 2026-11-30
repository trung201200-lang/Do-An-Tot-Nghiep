// Isolated browser/API fixtures only; no live database or login.
export async function runFeedbackChecks(ctx) {
  const { assert,check,evaluate,waitFor,until,click,fill,nav,login,send,noOverflow,screenshot,fixture,setRole }=ctx;
  const button = text => evaluate(`(()=>{const b=Array.from(document.querySelectorAll('.tickets button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length);b?.focus();b?.click();})()`);
  const has = text => evaluate(`Array.from(document.querySelectorAll('.tickets button')).some(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`);
  const settled = () => until(()=>evaluate("!document.querySelector('.tickets .loading-state')"),'Ticket request pending');
  const status = value => until(()=>evaluate(`!!document.querySelector('.ticket-detail__summary .ui-badge--status-${value}')`),'Status not refreshed');
  const writes = () => fixture.calls.filter(c=>c.method==='POST' && /\/(confirm|rework)$/.test(c.route));
  const prepare = () => {
    fixture.reset(); const row=fixture.rows[0];
    Object.assign(row,{status:'RESOLVED',assigned_to:22,solution:'Giải pháp mới nhất — chỉ dùng kiểm thử.',current_resolution:{id:501,version:1,content:'Giải pháp mới nhất — chỉ dùng kiểm thử.'}});
    return row;
  };
  const open = async()=>{await click('.ticket-table [data-open-ticket="101"]');await waitFor('.ticket-detail');await settled();};
  const reload = async()=>{await button('← Quay lại danh sách');await button('Làm mới danh sách');await settled();await open();};
  const confirmDialog = async(label)=>{await waitFor('dialog[open]');await button(label);};
  prepare();await login();await nav('Yêu cầu hỗ trợ');await waitFor('.ticket-table');await open();
  await check('EMPLOYEE sees latest IT solution, labels and both owner actions',async()=>{
    assert.equal(await has('Đã khắc phục'),true);assert.equal(await has('Vẫn còn lỗi'),true);
    assert.equal(await evaluate("document.querySelector('.ticket-detail__summary').textContent.includes('Đã xử lý — Vui lòng xác nhận')"),true);
    assert.equal(await evaluate("document.querySelector('.ticket-detail__main').textContent.includes('Giải pháp mới nhất')"),true);
  });
  await check('Confirmation modal cancellation sends no request and restores focus',async()=>{
    const before=writes().length;await button('Đã khắc phục');await waitFor('dialog[open]');
    await button('Hủy');await until(()=>evaluate("!document.querySelector('dialog[open]')"),'Dialog still open');
    assert.equal(writes().length,before);assert.equal(await evaluate("document.activeElement.textContent.trim()"),'Đã khắc phục');
  });
  await check('Confirm double-click sends one version-bound request and refreshes CLOSED/timeline',async()=>{
    const before=writes().length;fixture.waitMutation=500;
    await button('Đã khắc phục');await waitFor('dialog[open]');
    await evaluate("(()=>{const b=Array.from(document.querySelectorAll('dialog button')).find(b=>b.textContent==='Xác nhận hoàn tất');b.click();b.click();})()");
    await waitFor('.tickets .loading-state');await status('CLOSED');await settled();fixture.waitMutation=0;
    assert.equal(writes().length,before+1);assert.deepEqual(writes().at(-1).input,{solutionId:501});assert.ok(writes().at(-1).key);
    assert.equal(await has('Đã khắc phục'),false);assert.equal(await has('Vẫn còn lỗi'),false);
    assert.equal(await evaluate("document.querySelector('.ticket-detail__summary').textContent.includes('Đã khắc phục — Hoàn tất')"),true);
    assert.equal(await evaluate("document.querySelector('.ticket-timeline').textContent.includes('Nhân viên xác nhận')"),true);
  });
  await check('Rework requires reason and confirmation; API error preserves input',async()=>{
    prepare();await reload();await button('Vẫn còn lỗi');await waitFor('#ticket-rework-reason');
    const before=writes().length;await button('Gửi phản hồi');await waitFor('#ticket-rework-error');assert.equal(writes().length,before);
    await fill('#ticket-rework-reason','Vẫn chưa kết nối được.');fixture.mutationStatus=500;
    await button('Gửi phản hồi');await confirmDialog('Xác nhận gửi phản hồi');await settled();await waitFor('.tickets [role="alert"]');
    assert.equal(await evaluate("document.querySelector('#ticket-rework-reason').value"),'Vẫn chưa kết nối được.');fixture.mutationStatus=200;
  });
  await check('Rework success preserves assignee/priority and renders reason as safe text',async()=>{
    const row=fixture.rows[0],assignee=row.assigned_to,priority=row.priority;
    const reason='<img src=x onerror="window.__ticketXss=1"> Vẫn lỗi.';
    await fill('#ticket-rework-reason',reason);await button('Gửi phản hồi');await confirmDialog('Xác nhận gửi phản hồi');await status('IN_PROGRESS');await settled();
    assert.equal(row.assigned_to,assignee);assert.equal(row.priority,priority);assert.equal(row.needs_rework,true);
    assert.equal(await evaluate("document.querySelector('.ticket-timeline').textContent.includes('<img src=x')"),true);
    assert.equal(await evaluate("!!window.__ticketXss || !!document.querySelector('.ticket-timeline img')"),false);
    assert.equal(await has('Đã khắc phục'),false);
  });
  await check('Lost success response retries same idempotency key without duplicate history',async()=>{
    prepare();await reload();fixture.loseFeedbackResponse=true;
    await button('Đã khắc phục');await confirmDialog('Xác nhận hoàn tất');await waitFor('.tickets [role="alert"]');await settled();
    const first=writes().at(-1),historyCount=fixture.rows[0].history.length;
    await button('Đã khắc phục');await confirmDialog('Xác nhận hoàn tất');await status('CLOSED');await settled();
    assert.equal(writes().at(-1).key,first.key);assert.equal(fixture.rows[0].history.length,historyCount);
  });
  await check('409 stale version blocks actions until detail refresh',async()=>{
    prepare();await reload();fixture.mutationStatus=409;
    await button('Đã khắc phục');await confirmDialog('Xác nhận hoàn tất');await waitFor('.tickets [role="alert"]');await settled();
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.ticket-feedback button')).every(b=>b.disabled)"),true);
    fixture.mutationStatus=200;fixture.rows[0].current_resolution={id:502,version:2,content:'Giải pháp phiên bản 2.'};
    await button('Làm mới chi tiết');await settled();await button('Đã khắc phục');await confirmDialog('Xác nhận hoàn tất');await status('CLOSED');
    assert.equal(writes().at(-1).input.solutionId,502);
  });
  await check('Success followed by failed GET disables further submissions until refreshed',async()=>{
    prepare();await reload();fixture.failDetailAfterMutation=true;
    await button('Đã khắc phục');await confirmDialog('Xác nhận hoàn tất');await settled();await waitFor('.tickets [role="alert"]');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.ticket-feedback button')).every(b=>b.disabled)"),true);
    fixture.failDetailAfterMutation=false;fixture.detailStatus=200;await button('Làm mới chi tiết');await status('CLOSED');await settled();
  });
  await check('Legacy without IT version and foreign owner cannot submit confirmation',async()=>{
    const row=prepare();row.current_resolution=null;await reload();assert.equal(await has('Đã khắc phục'),false);
    prepare().created_by=999;await reload();assert.equal(await has('Đã khắc phục'),false);
  });
  await check('EMPLOYEE responsive 390/320px and keyboard reason/dialog focus',async()=>{
    prepare();await reload();
    for(const width of [390,320]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});await noOverflow();
      await button('Vẫn còn lỗi');await waitFor('#ticket-rework-reason');await fill('#ticket-rework-reason','Phản hồi dài '.repeat(200));
      await button('Gửi phản hồi');await waitFor('dialog[open]');await noOverflow();
      assert.equal(await evaluate("document.activeElement.textContent.trim()"),'Hủy');
      await screenshot('feedback-'+width);await button('Hủy');
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,mobile:false,deviceScaleFactor:1});
  });
  for(const role of ['IT','ADMIN'])await check(role+' cannot see owner actions or bypass close/reopen',async()=>{
    await click('[aria-label="Đăng xuất"]');await waitFor('.login-page');setRole(role);prepare();await login();await nav('Yêu cầu hỗ trợ');await waitFor('.ticket-table');await open();
    for(const label of ['Đã khắc phục','Vẫn còn lỗi','Đóng Ticket','Xử lý lại'])assert.equal(await has(label),false);
    if(role==='ADMIN'){fixture.rows[0].status='IN_PROGRESS';await button('Làm mới chi tiết');await settled();assert.equal(await evaluate("!!document.querySelector('#ticket-solution')"),false);}
  });
}
