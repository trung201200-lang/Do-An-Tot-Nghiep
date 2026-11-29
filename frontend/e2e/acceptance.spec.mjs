import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { accounts, connect, guard, loginApi, loginPage, api, requestKey, runLabel, db, baseURL, apiURL, mainSnapshot, baselineFile, target } from './support.mjs';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
test.describe.configure({ mode: 'serial' });
let c, tokens, original, a, b, d, bRework, bAdmin, kbId, embedder, corpus;
const identities = accounts();
const privateReason = `INTERNAL-${runLabel}`;
const solutions = ['Kiểm tra kết nối và cấu hình thiết bị.', 'Đã kiểm tra lại kết nối và sửa cấu hình.', 'Kiểm tra lại toàn bộ kết nối sau chuyển giao.'];
async function detail(request, t, role = 'admin') { return (await api(request, tokens[role], 'GET', `/tickets/${t.id}`)).ticket; }
async function state(t) {
  const [[ticket]] = await c.execute('SELECT * FROM tickets WHERE id=?', [t.id]);
  const result = { ticket };
  for (const table of ['ticket_history','ticket_solutions','ticket_feedback','ticket_assignments','ticket_notifications']) result[table] = (await c.execute(`SELECT * FROM ${table} WHERE ticket_id=? ORDER BY id`, [t.id]))[0];
  return result;
}
async function create(request, suffix) {
  return (await api(request, tokens.employee, 'POST', '/tickets', { title: `[${runLabel}-${suffix}] Wi-Fi kiểm thử`, description: 'Dữ liệu nghiệm thu riêng của lượt chạy.' }, 201)).ticket;
}
async function assign(request, t, to, from = null, key = requestKey()) {
  return api(request, tokens.admin, 'PATCH', `/tickets/${t.id}/assignment`, { assigneeId: identities[to].id, expectedAssigneeId: from }, 200, key);
}
async function resolve(request, t, version, role = 'itA') {
  await api(request, tokens[role], 'PATCH', `/tickets/${t.id}/status`, { status: 'RESOLVED', solution: solutions[version - 1] });
  return detail(request, t);
}
async function resolvedFixture(request, suffix) {
  const t = await create(request, suffix); await assign(request, t, 'itA');
  await api(request, tokens.itA, 'PATCH', `/tickets/${t.id}/accept`, {});
  await api(request, tokens.itA, 'PATCH', `/tickets/${t.id}/priority`, { priority: 'HIGH' });
  await api(request, tokens.itA, 'PATCH', `/tickets/${t.id}/status`, { status: 'IN_PROGRESS' });
  await resolve(request, t, 1); return t;
}
const nav = (page, label) => page.locator('.sidebar__nav').getByRole('button', { name: label, exact: true }).click();
async function openTicket(page, t) {
  await nav(page, 'Yêu cầu hỗ trợ');
  await page.locator('#ticket-search').fill(t.code);
  await page.locator(`[data-open-ticket="${t.id}"]:visible`).click();
  await expect(page.locator('.ticket-detail')).toBeVisible();
}
test.beforeAll(async ({ request }) => {
  c = await connect(); await guard(c); tokens = {};
  for (const role of ['employee','itA','itB','admin']) tokens[role] = await loginApi(request, role);
  // A real authenticated API fingerprint must match the guarded SQL database.
  const rows = (await c.query('SELECT id FROM tickets ORDER BY id'))[0];
  const listed = (await api(request, tokens.admin, 'GET', '/tickets')).tickets;
  expect(listed.map(t => t.id).sort((x,y) => x-y)).toEqual(rows.map(t => t.id));
  original = {};
  for (const table of db.EXTENDED_TABLES) { const [rows] = await c.query(`SELECT * FROM ${table} ORDER BY id`); original[table] = { ids: rows.map(r => r.id), hash: db.digest(JSON.stringify(rows)) }; }
});
test.beforeEach(async () => { await guard(c); });
test.afterAll(async () => { if (c) await c.end(); });

test('TC09 - EMPLOYEE creates NEW LOW unassigned Ticket through real website', async ({ page }) => {
  await loginPage(page, 'employee'); await nav(page, 'Yêu cầu hỗ trợ');
  await page.getByRole('button', { name: 'Tạo yêu cầu', exact: true }).click();
  await page.locator('#ticket-title').fill(`[${runLabel}-A] Wi-Fi kiểm thử`);
  await page.locator('#ticket-description').fill('Dữ liệu nghiệm thu riêng của lượt chạy.');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Gửi yêu cầu', exact: true }).click();
  const response = await saved; expect(response.status()).toBe(201); a = (await response.json()).ticket;
  expect(a.status).toBe('NEW'); expect(a.priority).toBe('LOW'); expect(a.assigned_to).toBeNull();
  const s = await state(a); expect(s.ticket.created_by).toBe(identities.employee.id); expect(s.ticket_history).toHaveLength(1);
});
test('TC10 - ADMIN assigns ACTIVE IT with confirmation and rejects invalid assignee', async ({ page, request }) => {
  await api(request, tokens.admin, 'PATCH', `/tickets/${a.id}/assignment`, { assigneeId: identities.employee.id, expectedAssigneeId: null }, 400, requestKey());
  await loginPage(page, 'admin'); await openTicket(page, a);
  await page.locator('#ticket-assignee').selectOption(String(identities.itA.id));
  await page.getByRole('button', { name: 'Xác nhận phân công', exact: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.getByRole('button', { name: 'Đồng ý phân công', exact: true }).click();
  await expect.poll(async () => (await state(a)).ticket.assigned_to).toBe(identities.itA.id);
  expect((await state(a)).ticket.status).toBe('NEW');
});
test('TC11 - Only assigned IT accepts assigned NEW', async ({ request }) => {
  await api(request, tokens.itB, 'PATCH', `/tickets/${a.id}/accept`, {}, 403);
  await api(request, tokens.admin, 'PATCH', `/tickets/${a.id}/accept`, {}, 403);
  await api(request, tokens.itA, 'PATCH', `/tickets/${a.id}/accept`, {});
  expect((await state(a)).ticket.status).toBe('RECEIVED');
});
test('TC12 - IT processes and submits solution version 1 through website', async ({ page, request }) => {
  await api(request, tokens.itA, 'PATCH', `/tickets/${a.id}/status`, { status: 'IN_PROGRESS' });
  await loginPage(page, 'itA'); await openTicket(page, a);
  await page.locator('#ticket-solution').fill(solutions[0]);
  await page.getByRole('button', { name: 'Đánh dấu đã giải quyết', exact: true }).click();
  await expect.poll(async () => (await state(a)).ticket.status).toBe('RESOLVED');
  const s = await state(a); expect(s.ticket_solutions).toHaveLength(1); expect(s.ticket_solutions[0].author_id).toBe(identities.itA.id);
});
test('TC13 - EMPLOYEE confirms and automatically closes through website', async ({ page }) => {
  await loginPage(page, 'employee'); await openTicket(page, a);
  await page.getByRole('button', { name: 'Đã khắc phục', exact: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.locator('dialog[open]').getByRole('button', { name: 'Xác nhận hoàn tất', exact: true }).click();
  await expect.poll(async () => (await state(a)).ticket.status).toBe('CLOSED');
  await expect(page.locator('.ticket-feedback')).toHaveCount(0);
});
test('TC14 - Employee rework requires reason and preserves priority assignee solution', async ({ request }) => {
  b = await resolvedFixture(request, 'B'); const before = await state(b); const current = await detail(request, b);
  await api(request, tokens.employee, 'POST', `/tickets/${b.id}/rework`, { solutionId: current.current_resolution.id, reason: '' }, 400, requestKey());
  bRework = { body: { solutionId: current.current_resolution.id, reason: 'Vẫn còn lỗi kết nối.' }, key: requestKey() };
  await api(request, tokens.employee, 'POST', `/tickets/${b.id}/rework`, bRework.body, 200, bRework.key);
  const afterRework = await state(b);
  expect((await api(request, tokens.employee, 'POST', `/tickets/${b.id}/rework`, bRework.body, 200, bRework.key)).replayed).toBe(true);
  expect(await state(b)).toEqual(afterRework);
  const after = await state(b); expect(after.ticket.status).toBe('IN_PROGRESS');
  for (const key of ['assigned_to','priority','solution']) expect(after.ticket[key]).toBe(before.ticket[key]);
  expect(after.ticket_solutions).toEqual(before.ticket_solutions);
});
test('TC15 - ADMIN rework keeps IT solution and records internal reason', async ({ request }) => {
  const current = await resolve(request, b, 2); const before = await state(b);
  bAdmin = { body: { solutionId: current.current_resolution.id, reason: privateReason }, key: requestKey() };
  await api(request, tokens.admin, 'POST', `/tickets/${b.id}/admin-rework`, bAdmin.body, 200, bAdmin.key);
  const afterRework = await state(b);
  expect((await api(request, tokens.admin, 'POST', `/tickets/${b.id}/admin-rework`, bAdmin.body, 200, bAdmin.key)).replayed).toBe(true);
  expect(await state(b)).toEqual(afterRework);
  const after = await state(b); expect(after.ticket.status).toBe('IN_PROGRESS');
  for (const key of ['assigned_to','priority','solution']) expect(after.ticket[key]).toBe(before.ticket[key]);
  expect(after.ticket_solutions).toEqual(before.ticket_solutions);
});
test('TC16 - Handoff to IT B preserves current status priority and solution', async ({ request }) => {
  const before = await state(b); await assign(request, b, 'itB', identities.itA.id); const after = await state(b);
  expect(after.ticket.assigned_to).toBe(identities.itB.id);
  for (const key of ['status','priority','solution']) expect(after.ticket[key]).toBe(before.ticket[key]);
  expect(after.ticket_assignments).toHaveLength(2);
});
test('TC17 - Former assignee cannot resolve; current IT writes new version', async ({ request }) => {
  await api(request, tokens.admin, 'PATCH', `/tickets/${b.id}/status`, { status: 'RESOLVED', solution: 'Rejected admin write.' }, 403);
  await api(request, tokens.itA, 'PATCH', `/tickets/${b.id}/status`, { status: 'RESOLVED', solution: 'Rejected old IT write.' }, 403);
  await resolve(request, b, 3, 'itB');
  const s = await state(b); expect(s.ticket_solutions.map(x => x.content)).toEqual(solutions);
  expect(s.ticket_solutions[2].author_id).toBe(identities.itB.id);
});
test('TC18 - IT and ADMIN cannot close or overwrite solution', async ({ request }) => {
  const before = await state(b);
  for (const role of ['itB','admin']) await api(request, tokens[role], 'PATCH', `/tickets/${b.id}/status`, { status: 'CLOSED' }, 409);
  await api(request, tokens.admin, 'PATCH', `/tickets/${b.id}/status`, { status: 'RESOLVED', solution: 'Rejected admin write.' }, 409);
  expect(await state(b)).toEqual(before);
});
test('TC19 - Latest solution owner confirmation preserves all versions and timeline', async ({ request }) => {
  const current = await detail(request, b); await api(request, tokens.employee, 'POST', `/tickets/${b.id}/confirm`, { solutionId: current.current_resolution.id }, 200, requestKey());
  const s = await state(b); expect(s.ticket.status).toBe('CLOSED'); expect(s.ticket_solutions.map(x => x.content)).toEqual(solutions);
  expect((await detail(request, b)).history.map(x => x.id)).toEqual(s.ticket_history.map(x => x.id));
});
test('TC20 - Stale solution version is rejected without data change', async ({ request }) => {
  d = await resolvedFixture(request, 'C'); const old = await detail(request, d);
  await api(request, tokens.employee, 'POST', `/tickets/${d.id}/rework`, { solutionId: old.current_resolution.id, reason: 'Cần kiểm tra lại.' }, 200, requestKey());
  await resolve(request, d, 2); const before = await state(d);
  await api(request, tokens.employee, 'POST', `/tickets/${d.id}/confirm`, { solutionId: old.current_resolution.id }, 409, requestKey());
  expect(await state(d)).toEqual(before);
});
test('TC21 - Notifications have exactly the correct recipients', async () => {
  const s = await state(b); const [admins] = await c.query("SELECT id FROM users WHERE role='ADMIN' AND status='ACTIVE'");
  const employeeNotices = s.ticket_notifications.filter(n => n.type === 'EMPLOYEE_REWORK');
  expect(employeeNotices.map(n => n.recipient_id).sort((x,y) => x-y)).toEqual([...new Set([identities.itA.id,...admins.map(x => x.id)])].sort((x,y) => x-y));
  expect(s.ticket_notifications.filter(n => n.type === 'ADMIN_REWORK').map(n => n.recipient_id)).toEqual([identities.itA.id]);
});
test('TC22 - Retry from an older solution is rejected without duplicating records', async ({ request }) => {
  const before = await state(b);
  await api(request, tokens.employee, 'POST', `/tickets/${b.id}/rework`, bRework.body, 409, bRework.key);
  await api(request, tokens.admin, 'POST', `/tickets/${b.id}/admin-rework`, bAdmin.body, 409, bAdmin.key);
  expect(await state(b)).toEqual(before);
});
test('TC23 - Notification access and read are limited to recipient', async ({ request }) => {
  const n = (await state(b)).ticket_notifications.find(n => n.recipient_id === identities.itB.id);
  const other = await api(request, tokens.itA, 'GET', '/notifications?limit=100'); expect(other.notifications.some(x => x.id === n.id)).toBe(false);
  await api(request, tokens.itA, 'PATCH', `/notifications/${n.id}/read`, {}, 404);
  const first = await api(request, tokens.itB, 'PATCH', `/notifications/${n.id}/read`, {});
  const again = await api(request, tokens.itB, 'PATCH', `/notifications/${n.id}/read`, {}); expect(again.notification.read_at).toBe(first.notification.read_at);
});
test('TC24 - Opening notification navigates to its Ticket', async ({ page }) => {
  const n = (await state(b)).ticket_notifications.find(n => n.recipient_id === identities.itB.id);
  await loginPage(page, 'itB'); await page.locator('.notifications > button').click();
  await page.locator(`[data-notification-id="${n.id}"]`).click(); await expect(page.locator('.ticket-detail')).toContainText(b.code);
});
test('TC25 - Rework is first in IT list and Dashboard without priority change', async ({ request, page }) => {
  const current = await detail(request, d); const before = await state(d);
  await api(request, tokens.employee, 'POST', `/tickets/${d.id}/rework`, { solutionId: current.current_resolution.id, reason: 'Cần hỗ trợ tiếp.' }, 200, requestKey());
  const rows = (await api(request, tokens.itA, 'GET', '/tickets')).tickets; expect(rows[0].id).toBe(d.id);
  expect((await state(d)).ticket.priority).toBe(before.ticket.priority);
  await loginPage(page, 'itA'); await expect(page.locator('.dashboard-ticket-list [data-ticket-id]').first()).toHaveAttribute('data-ticket-id', String(d.id));
  const [mine] = await c.execute('SELECT status FROM tickets WHERE assigned_to=?', [identities.itA.id]);
  await expect(page.locator('[data-metric="assigned"] .dashboard-metric-value')).toHaveText(String(mine.length));
});
test('TC26 - Three roles render at desktop 390 and 320 without overflow', async ({ browser }) => {
  for (const role of ['employee','itA','admin']) { const page = await browser.newPage();
    try { await loginPage(page, role); await openTicket(page, b);
      for (const width of [1440,390,320]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
    } finally { await page.close(); }
  }
});
test('TC27 - Real browser network loss displays error and recovers', async ({ page, context }) => {
  await loginPage(page, 'employee'); await context.setOffline(true);
  try { await nav(page, 'Yêu cầu hỗ trợ'); await expect(page.locator('.tickets [role="alert"]')).toBeVisible(); }
  finally { await context.setOffline(false); }
  await page.reload(); await expect(page.locator('.dashboard')).toBeVisible(); await nav(page, 'Yêu cầu hỗ trợ');
  await expect(page.locator(`[data-open-ticket="${b.id}"]:visible`)).toBeVisible();
});
test('TC28 - Invalid JWT returns to login and removes privileges', async ({ page }) => {
  await loginPage(page, 'admin'); await page.evaluate(() => sessionStorage.setItem('it_support_token', 'invalid-test-session'));
  await page.reload(); await expect(page.locator('#email')).toBeVisible(); await expect(page.locator('.app-shell')).toHaveCount(0);
});
test('TC29 - Real network latency shows loading then successful data', async ({ page, context }) => {
  await loginPage(page, 'employee'); const channel = await context.newCDPSession(page); await channel.send('Network.enable');
  await channel.send('Network.emulateNetworkConditions', { offline: false, latency: 900, downloadThroughput: -1, uploadThroughput: -1 });
  try { await nav(page, 'Yêu cầu hỗ trợ'); await expect(page.locator('.tickets .loading-state')).toBeVisible(); await expect(page.locator(`[data-open-ticket="${a.id}"]:visible`)).toBeVisible(); }
  finally { await channel.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await channel.detach(); }
});
test('TC30 - Validation 400 404 409 leaves Ticket unchanged', async ({ request }) => {
  const before = await state(d);
  await api(request, tokens.employee, 'POST', '/tickets', { title: '', description: '' }, 400);
  await api(request, tokens.admin, 'GET', '/tickets/2147483647', undefined, 404);
  await api(request, tokens.itA, 'PATCH', `/tickets/${d.id}/priority`, { priority: 'INVALID' }, 400);
  await api(request, tokens.employee, 'POST', `/tickets/${d.id}/confirm`, { solutionId: (await detail(request, d)).current_resolution.id }, 409, requestKey());
  expect(await state(d)).toEqual(before);
});
test('TC31 - Employee searches and reads real PUBLISHED Knowledge Base', async ({ page, request }) => {
  const rows = (await api(request, tokens.employee, 'GET', '/knowledge')).articles; expect(rows.length).toBeGreaterThan(0); expect(rows.every(x => x.status === 'PUBLISHED')).toBe(true);
  await loginPage(page, 'employee'); await nav(page, 'Kho kiến thức'); await page.locator('#kb-search').fill(rows[0].code);
  await page.locator(`[data-open-article="${rows[0].id}"]`).click(); await expect(page.locator('.kb-detail')).toBeVisible();
  await expect(page.locator('#kb-status-filter')).toHaveCount(0);
});
test('TC32 - KB management permissions and publication are enforced', async ({ request }) => {
  const body = { title: `[${runLabel}] Bài kiểm thử`, content: 'Nội dung kiểm thử quyền quản lý trong database riêng.' };
  await api(request, tokens.employee, 'POST', '/knowledge', body, 403);
  const created = await api(request, tokens.itA, 'POST', '/knowledge', body, 201); kbId = created.article.id;
  await api(request, tokens.employee, 'GET', `/knowledge/${kbId}`, undefined, 403);
  await api(request, tokens.employee, 'PUT', `/knowledge/${kbId}`, body, 403);
  await api(request, tokens.itA, 'PATCH', `/knowledge/${kbId}/status`, { status: 'PUBLISHED' });
  expect((await api(request, tokens.employee, 'GET', `/knowledge/${kbId}`)).article.status).toBe('PUBLISHED');
  await api(request, tokens.admin, 'PATCH', `/knowledge/${kbId}/status`, { status: 'ARCHIVED' });
});
test('TC33 - Real cached E5 retrieves Wi-Fi and printer articles', async ({}, info) => {
  let result;
  try { result = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../backend/tools/check-local-retrieval.cjs', import.meta.url)), '--database', target], {encoding:'utf8',windowsHide:true,timeout:60000,stdio:['ignore','pipe','pipe']})); }
  catch { throw new Error('E5_PROBE_FAILED'); }
  if(result.status==='BLOCKED'){info.annotations.push({type:'blocked',description:'E5 cache missing; no model downloaded'});test.skip();}
  expect(result.status).toBe('PASS');expect(result.networkCalls).toBe(0);embedder=true;
  fs.mkdirSync('.cache',{recursive:true});fs.writeFileSync('.cache/retrieval-results.json',JSON.stringify(result,null,2));
});
async function ollamaReady() {
  try { const r = await fetch(`${process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'}/api/tags`, { signal: AbortSignal.timeout(2000) }); const b = await r.json(); return r.ok && b.models.some(m => m.name === process.env.OLLAMA_MODEL); } catch { return false; }
}
test('TC34 - Real Ollama answers Wi-Fi and printer with verified KB sources', async ({ request }, info) => {
  if (!await ollamaReady()) { info.annotations.push({ type: 'blocked', description: 'Configured Ollama/model unavailable; no mock substituted' }); test.skip(); }
  for (const [question, code] of [['Máy tính không kết nối được Wi-Fi văn phòng, hãy hướng dẫn cách xử lý.', 'KB-000008'], ['Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?', 'KB-000009']]) {
    const answer = await api(request, tokens.employee, 'POST', '/rag/ask', { question }); expect(answer.answered).toBe(true); expect(answer.sources.map(s => s.code)).toContain(code);
  }
});
test('TC35 - Out-of-KB question safely falls back without creating Ticket', async ({ request }, info) => {
  if (!embedder) { info.annotations.push({ type: 'blocked', description: 'E5 unavailable; real RAG fallback not measured' }); test.skip(); }
  const [[before]] = await c.query('SELECT COUNT(*) AS n FROM tickets');
  const answer = await api(request, tokens.employee, 'POST', '/rag/ask', { question: 'Hãy dự đoán đội vô địch World Cup năm 2030 và giá vàng năm 2040.' });
  expect(answer.answered).toBe(false); expect(answer.sources).toEqual([]);
  expect((await c.query('SELECT COUNT(*) AS n FROM tickets'))[0][0].n).toBe(before.n);
});
test('TC35b - Real unavailable Ollama reports safe failure, no unsupported answer', async ({ request }, info) => {
  if (await ollamaReady() || !embedder) { info.annotations.push({ type: 'scope', description: 'Requires an already unavailable Ollama and cached E5; no service stopped' }); test.skip(); }
  const result = await api(request, tokens.employee, 'POST', '/rag/ask', { question: 'Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?' }, 503);
  expect(result.success).toBe(false); expect(result.code).toBe('OLLAMA_UNAVAILABLE'); expect(result.answer).toBeUndefined();
});
test('TC36 - Protected APIs reject missing JWT', async ({ request }) => {
  for (const route of ['/tickets','/knowledge','/users','/notifications','/auth/me']) await api(request, null, 'GET', route, undefined, 401);
  await api(request, null, 'POST', '/tickets', { title: runLabel, description: 'Unauthorized' }, 401);
});
test('TC37 - Role and ownership restrictions are enforced by backend', async ({ request }) => {
  await api(request, tokens.employee, 'GET', '/users', undefined, 403);
  await api(request, tokens.itA, 'GET', '/tickets/assignees', undefined, 403);
  await api(request, tokens.employee, 'PATCH', `/tickets/${d.id}/accept`, {}, 403);
  const [foreign] = await c.execute('SELECT id FROM tickets WHERE created_by<>? LIMIT 1', [identities.employee.id]);
  expect(foreign.length, 'A foreign-owner fixture is required').toBe(1);
  await api(request, tokens.employee, 'GET', `/tickets/${foreign[0].id}`, undefined, 403);
});
test('TC38 - Employee cannot see ADMIN internal reason in list detail or UI', async ({ request, page }) => {
  for (const route of ['/tickets', `/tickets/${b.id}`]) { const value = await api(request, tokens.employee, 'GET', route); expect(JSON.stringify(value)).not.toContain(privateReason); expect(JSON.stringify(value)).not.toContain('ADMIN_REWORK'); }
  expect(JSON.stringify(await detail(request, b, 'admin'))).toContain(privateReason);
  await loginPage(page, 'employee'); await openTicket(page, b); await expect(page.locator('.ticket-solutions')).toHaveCount(0); await expect(page.locator('.ticket-detail')).not.toContainText(privateReason);
});
test('TC39 - Concurrent confirm vs admin rework commits exactly one outcome', async ({ request }) => {
  const current = await resolve(request, d, 3); const before = await state(d);
  const replies = await Promise.all([['employee','confirm',{solutionId:current.current_resolution.id}],['admin','admin-rework',{solutionId:current.current_resolution.id,reason:privateReason}]].map(async ([role,action,body]) => {
    let response; try { response = await request.post(`${apiURL}/api/tickets/${d.id}/${action}`, { headers: { Authorization: `Bearer ${tokens[role]}`, 'Idempotency-Key': requestKey() }, data: body }); } catch { throw new Error('CONCURRENCY_TRANSPORT_ERROR'); }
    return response.status();
  }));
  expect(replies.sort()).toEqual([200,409]); const after = await state(d);
  expect(after.ticket_feedback.length).toBe(before.ticket_feedback.length + 1); expect(after.ticket_history.length).toBe(before.ticket_history.length + 1); expect(after.ticket_solutions).toEqual(before.ticket_solutions);
});
test('TC40 - Main and all pre-existing test rows remain unchanged', async () => {
  const before = JSON.parse(fs.readFileSync(baselineFile, 'utf8')); const after = await mainSnapshot();
  expect(after).toEqual(before);
  for (const [table, snapshot] of Object.entries(original)) { const ids = new Set(snapshot.ids); const [rows] = await c.query(`SELECT * FROM ${table} ORDER BY id`); expect(db.digest(JSON.stringify(rows.filter(r => ids.has(r.id))))).toBe(snapshot.hash); }
});
