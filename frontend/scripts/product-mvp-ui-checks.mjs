// API-mock browser coverage only. Reuses the existing isolated CDP UI runner.
export async function runMvpChecks(c) {
  const {assert,check,evaluate,waitFor,until,click,fill,nav,login,send,noOverflow,screenshot,fixture,tickets,setRole,readDownload}=c;
  const settle=()=>until(()=>evaluate("!!document.querySelector('.dashboard')&&!document.querySelector('[data-source-status=loading]')"),'dashboard settled');
  const button=label=>evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
  const select=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  for(const role of ['EMPLOYEE','IT','ADMIN']) {
    setRole(role);
    await check(`${role}: donut values and accessible legend drilldown`,async()=>{
      await login('.dashboard');await settle();
      assert.equal(await evaluate("document.querySelectorAll('.status-donut circle').length"),6);
      assert.equal(await evaluate("Number(document.querySelector('.donut-total').textContent)"),role==='EMPLOYEE'?5:10);
      await noOverflow();if(role==='ADMIN')await screenshot('01-dashboard-admin-API-MOCK');
      await click('[data-distribution="IN_PROGRESS"] button');await waitFor('#ticket-status-filter');
      assert.equal(await evaluate("document.querySelector('#ticket-status-filter').value"),'IN_PROGRESS');
      assert.equal(await evaluate("document.querySelectorAll('.ticket-table tbody tr').length"),role==='EMPLOYEE'?1:2);
    });
    await check(`${role}: five-column board shares filters and opens exact ticket`,async()=>{
      await button('Kanban');await waitFor('.ticket-board');assert.equal(await evaluate("document.querySelectorAll('.kanban-column').length"),5);
      const id=await evaluate("document.querySelector('.kanban-card [data-open-ticket]').dataset.openTicket");
      await click('.kanban-card [data-open-ticket]');await waitFor('.ticket-detail');assert.equal(await evaluate("document.querySelector('.ticket-page__heading h2').textContent"),`Chi tiết TKT-${id.padStart(6,'0')}`);
      await button('← Quay lại danh sách');await waitFor('#ticket-search');await button('Kanban');await fill('#ticket-search','không có kết quả');await waitFor('.empty-state');await fill('#ticket-search','');await waitFor('.ticket-board');
      await button('Xóa bộ lọc');await waitFor('.ticket-board');assert.equal(await evaluate("document.querySelectorAll('.kanban-card').length"),role==='EMPLOYEE'?5:10);
      if(role==='ADMIN')await screenshot('02-kanban-API-MOCK');
    });
    await check(`${role}: export uses current filter and downloads a file`,async()=>{
      await select('#ticket-priority-filter','LOW');await button('Xuất CSV');await until(()=>fixture.exports.length>0&&fixture.exports.at(-1).role===role,'export request');
      assert.equal(fixture.exports.at(-1).query.priority,'LOW');await until(()=>Boolean(readDownload()),'CSV download');
      assert.deepEqual([...readDownload().subarray(0,3)],[239,187,191]);assert.ok(readDownload().toString('utf8').includes('Máy in kiểm thử'));
      await waitFor('.ticket-page [role="status"]');if(role==='ADMIN')await screenshot('03-csv-download-API-MOCK');
    });
    await check(`${role}: profile name only and immediate sidebar/header update`,async()=>{
      await click('.account-dropdown summary');await button('Mở hồ sơ cá nhân');await waitFor('#profile-name');await until(()=>evaluate("!!document.querySelector('.profile-stats')"),'profile stats');
      await fill('#profile-name',' ');await button('Lưu tên hiển thị');await waitFor('#profile-name-error');
      await fill('#profile-name',`Tên kiểm thử ${role}`);await button('Lưu tên hiển thị');
      await until(()=>evaluate(`document.querySelector('.sidebar__account strong').textContent===${JSON.stringify('Tên kiểm thử '+role)}`),'name reflected');
      assert.deepEqual(fixture.profileBodies.at(-1),{name:`Tên kiểm thử ${role}`});
      assert.equal(await evaluate("!!document.querySelector('#profile-email, #profile-role, #profile-password')"),false);
      if(role==='ADMIN')await screenshot('04-profile-API-MOCK');
    });
    await check(`${role}: profile API error preserves input`,async()=>{
      fixture.profileStatus=503;await fill('#profile-name','Giữ dữ liệu nhập');await button('Lưu tên hiển thị');await waitFor('#profile-name-error');assert.equal(await evaluate("document.querySelector('#profile-name').value"),'Giữ dữ liệu nhập');fixture.profileStatus=200;
    });
    await check(`${role}: server KB content search and safe snippet`,async()=>{
      await nav('Kho kiến thức');await waitFor('#kb-search');await fill('#kb-search','Nội dung');await button('Tìm cả nội dung');await waitFor('.kb-search-results .kb-snippet');
      assert.equal(fixture.searchCalls.at(-1).query.q,'Nội dung');assert.equal(await evaluate("document.querySelector('.kb-snippet').children.length"),0);assert.equal(await evaluate('Boolean(window.__kbUnsafe)'),false);
      if(role==='EMPLOYEE')assert.equal(await evaluate("!!document.querySelector('#kb-status-filter')"),false);
      if(role==='ADMIN')await screenshot('05-kb-content-search-API-MOCK');
    });
    await check(`${role}: KB pagination, empty and API error remain distinct`,async()=>{
      await fill('#kb-search','phân trang');await button('Tìm cả nội dung');await until(()=>evaluate("document.querySelectorAll('.kb-search-results .kb-list>li').length===20"),'20 search results');await button('Trang sau');await until(()=>evaluate("document.querySelectorAll('.kb-search-results .kb-list>li').length===1"),'last page');assert.equal(fixture.searchCalls.at(-1).query.offset,'20');
      await fill('#kb-search','không có bài');await button('Tìm cả nội dung');await waitFor('.kb-search-results .empty-state');
      fixture.searchStatus=503;await fill('#kb-search','máy in');await button('Tìm cả nội dung');await waitFor('.kb-search-results [role="alert"]');assert.equal(await evaluate("!!document.querySelector('.kb-search-results .empty-state')"),false);fixture.searchStatus=200;await button('Thử lại tìm kiếm');await waitFor('.kb-search-results .kb-snippet');
    });
    if(role==='ADMIN') {
      await check('Priority and workload charts drill down to matching rows',async()=>{
        await nav('Tổng quan');await settle();await click('[data-priority-chart="HIGH"]');await waitFor('#ticket-priority-filter');assert.equal(await evaluate("document.querySelector('#ticket-priority-filter').value"),'HIGH');
        await nav('Tổng quan');await settle();await click('.dashboard-workload');await waitFor('.ticket-table tbody tr');assert.equal(await evaluate("document.querySelectorAll('.ticket-table tbody tr').length"),3);
      });
      await check('Rework indicator and keyboard board opening',async()=>{
        const row=tickets.tickets.find(t=>t.status==='IN_PROGRESS');row.needs_rework=true;
        await nav('Tổng quan');await settle();await nav('Yêu cầu hỗ trợ');await waitFor('#ticket-search');await button('Kanban');await waitFor('.ticket-board');assert.ok(await evaluate("document.querySelector('.ticket-board').textContent.includes('Cần xử lý lại')"));
        await evaluate("new Promise(resolve=>requestAnimationFrame(()=>{document.querySelector('.kanban-card button').focus();resolve();}))");
        assert.equal(await evaluate("document.activeElement.hasAttribute('data-open-ticket')"),true);
        await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await waitFor('.ticket-detail');
      });
      for(const width of [390,320])await check(`Dashboard, board and profile responsive at ${width}px`,async()=>{
        await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});
        for(const label of ['Tổng quan','Yêu cầu hỗ trợ','Hồ sơ cá nhân']){await nav(label);await waitFor(label==='Tổng quan'?'.dashboard':label==='Yêu cầu hỗ trợ'?'#ticket-search':'#profile-name');if(label==='Tổng quan')await settle();if(label==='Yêu cầu hỗ trợ'){await button('Kanban');await waitFor('.ticket-board');}await noOverflow();await screenshot(`mobile-${width}-${label==='Tổng quan'?'dashboard':label==='Yêu cầu hỗ trợ'?'kanban':'profile'}-API-MOCK`);}
      });
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,mobile:false,deviceScaleFactor:1});
    }
    await click('[aria-label="Đăng xuất"]');await waitFor('.login-page');
  }
}
