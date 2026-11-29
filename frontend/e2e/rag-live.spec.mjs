// Opt-in only: real browser, real login, real local API/model. No API interception.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { connect, guard, loginPage, accounts, db, apiURL } from './support.mjs';

test('RAG-LIVE - real UI answers sources fallback and responsive without database writes', async ({ page }, info) => {
  test.skip(process.env.RUN_LIVE_OLLAMA !== 'true', 'Opt-in local model acceptance');
  test.setTimeout(180000);
  const c = await connect();
  const results = [];
  let before;
  const errors = [];
  let businessWrites = 0;
  try {
    await guard(c); before = await db.snapshot(c);
    page.on('pageerror', () => errors.push('PAGE_ERROR'));
    page.on('request', request => {
      if (/\/api\/(tickets|knowledge|users|notifications)(?:\/|$)/.test(new URL(request.url()).pathname) && !['GET','HEAD','OPTIONS'].includes(request.method())) businessWrites++;
    });
    await loginPage(page, 'employee');
    // Cross-check the authenticated API identity, without exposing the token.
    expect(accounts().employee.role).toBe('EMPLOYEE');
    await page.locator('.sidebar__nav').getByRole('button', { name: 'Trợ lý AI', exact: true }).click();
    for (const [label, question, expected] of [
      ['wifi', 'Máy tính không kết nối được Wi-Fi văn phòng, hãy hướng dẫn cách xử lý.', 'KB-000008'],
      ['printer', 'Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?', 'KB-000009'],
      ['outside', 'Hãy dự đoán đội vô địch World Cup năm 2030 và giá vàng năm 2040.', null],
    ]) {
      await page.locator('#rag-question').fill(question);
      const pending = page.waitForResponse(r => r.url().endsWith('/api/rag/ask') && r.request().method() === 'POST');
      const start = Date.now();
      await page.getByRole('button', { name: 'Gửi câu hỏi', exact: true }).click();
      const response = await pending;
      const body = await response.json();
      const sourceCodes = (body.sources || []).map(s => s.code);
      results.push({ label, http: response.status(), latencyMs: Date.now() - start, answered: body.answered, sources: sourceCodes });
      expect(response.status()).toBe(200);
      expect(Object.keys(response.request().postDataJSON())).toEqual(['question']);
      expect(body.answered).toBe(Boolean(expected));
      const turn = page.locator('.rag-turn').last();
      await expect(turn).toHaveAttribute('data-turn-status', expected ? 'answered' : 'fallback');
      if (expected) {
        expect(sourceCodes).toContain(expected);
        const link = turn.locator(`[data-source-code="${expected}"]`);
        await expect(link).toBeVisible(); await link.click();
        await expect(page.locator('.rag-source-dialog .kb-detail')).toBeVisible();
        await page.getByRole('button', { name: 'Đóng bài tham khảo', exact: true }).click();
        expect(await turn.locator('.rag-answer script').count()).toBe(0);
      } else expect(sourceCodes).toEqual([]);
    }
    for (const width of [390,320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await expect(page.locator('#rag-question')).toBeVisible();
    }
    await page.locator('.rag-ticket-cta').last().click();
    await expect(page.locator('#ticket-description')).toHaveValue(/World Cup/);
    expect(businessWrites).toBe(0);
    expect(errors).toEqual([]);
    expect(JSON.stringify(await db.snapshot(c))).toBe(JSON.stringify(before));
  } finally {
    fs.mkdirSync('.cache', { recursive: true });
    fs.writeFileSync('.cache/ollama-live-ui-metrics.json', JSON.stringify({ time: new Date().toISOString(), apiURL, results, businessWrites, pageErrors: errors.length }, null, 2));
    await c.end();
  }
});

test('RAG-LIVE-OFFLINE - real disconnected Ollama shows safe error without unsupported answer', async ({ page }) => {
  test.skip(process.env.RUN_LIVE_OLLAMA_UNAVAILABLE !== 'true', 'Requires separately controlled daemon outage');
  const c = await connect();
  try {
    await guard(c); const before = await db.snapshot(c);
    // This test never stops a process. The operator controls only the owned test daemon.
    let disconnected = false;
    try { await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(2000) }); }
    catch { disconnected = true; }
    expect(disconnected).toBe(true);
    await loginPage(page, 'employee');
    await page.locator('.sidebar__nav').getByRole('button', { name: 'Trợ lý AI', exact: true }).click();
    await page.locator('#rag-question').fill('Tôi không in được tài liệu trên máy in văn phòng. Tôi nên kiểm tra những gì?');
    const pending = page.waitForResponse(r => r.url().endsWith('/api/rag/ask') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Gửi câu hỏi', exact: true }).click();
    const response = await pending;
    const body = await response.json();
    expect(response.status()).toBe(503); expect(body.code).toBe('OLLAMA_UNAVAILABLE'); expect(body.answer).toBeUndefined();
    await expect(page.locator('.rag-turn')).toHaveAttribute('data-turn-status', 'error');
    await expect(page.locator('.rag-turn [role="alert"]')).toBeVisible();
    await expect(page.locator('.rag-answer')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Dùng lại câu hỏi', exact: true })).toBeEnabled();
    expect(JSON.stringify(await db.snapshot(c))).toBe(JSON.stringify(before));
  } finally { await c.end(); }
});
