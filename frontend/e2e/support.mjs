import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
export const db = require('./tools/ticket-stage1-database.cjs');
export const deployment = require('./tools/ticket-deployment.cjs');
const log = console.log;
try { console.log = () => {}; require('./src/config/env'); } finally { console.log = log; }
export const target = process.env.ACCEPTANCE_DATABASE || 'it_support_rag_ticket_test_1794734813000_c150b5';
export const baseURL = process.env.ACCEPTANCE_WEB_URL || 'http://127.0.0.1:5174';
export const apiURL = process.env.ACCEPTANCE_API_URL || 'http://127.0.0.1:5001';
export function ensure(value, code) { if (!value) throw new Error(code); }
for (const value of [baseURL, apiURL]) {
  const u = new URL(value);
  ensure(u.hostname === '127.0.0.1' && !['5000','5173'].includes(u.port) && !u.username && !u.password, 'TEST_ORIGIN_GUARD');
}
ensure(db.TEST_NAME.test(target) && target !== db.SOURCE, 'TEST_DATABASE_GUARD');
const options = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER,
  password: process.env.DB_PASSWORD, dateStrings: true, timezone: 'Z', charset: 'utf8mb4' };
ensure(['127.0.0.1','localhost','::1'].includes(options.host), 'LOCAL_DATABASE_GUARD');
const mysql = require('mysql2/promise');
export const connect = (database = target) => mysql.createConnection({ ...options, database });
export const accountsPath = path.resolve(process.env.ACCEPTANCE_ACCOUNTS_FILE || fileURLToPath(new URL('../../backend/.cache/playwright-accounts.json', import.meta.url)));
export function accounts() {
  const value = JSON.parse(fs.readFileSync(accountsPath, 'utf8').replace(/^\uFEFF/, ''));
  for (const key of ['employee','itA','itB','admin']) ensure(value[key]?.id && typeof value[key].password === 'string', 'TEST_ACCOUNTS_INVALID');
  return value;
}
export async function guard(connection) {
  const [[selected]] = await connection.query('SELECT DATABASE() AS name');
  ensure(selected.name === target && db.TEST_NAME.test(selected.name), 'TEST_DATABASE_GUARD');
  ensure((await deployment.inspect(connection)).complete, 'SCHEMA_NOT_READY');
}
export async function loginApi(request, key) {
  const a = accounts()[key];
  let response;
  try { response = await request.post(`${apiURL}/api/auth/login`, { data: { email: a.email, password: a.password } }); }
  catch { throw new Error('LOGIN_TRANSPORT_ERROR'); }
  ensure(response.status() === 200, 'REAL_LOGIN_FAILED');
  const body = await response.json();
  ensure(body.user?.id === a.id && body.user.role === a.role && typeof body.token === 'string', 'API_DATABASE_IDENTITY_MISMATCH');
  return body.token;
}
export async function api(request, token, method, route, body, expected = 200, key) {
  let r;
  try { r = await request.fetch(`${apiURL}/api${route}`, { method, headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}),
  }, ...(body === undefined ? {} : { data: body }) }); }
  catch { throw new Error('API_TRANSPORT_ERROR'); }
  ensure(r.status() === expected, `HTTP_${r.status()}_EXPECTED_${expected}`);
  return r.json();
}
export async function loginPage(page, key) {
  const a = accounts()[key];
  try {
    await page.goto(baseURL); await page.locator('#email').waitFor();
    await page.locator('#email').fill(a.email); await page.locator('#password').fill(a.password);
    await page.locator('.login-submit').click(); await page.locator('.app-shell').waitFor();
  } catch { throw new Error('BROWSER_LOGIN_FAILED'); }
}
export const requestKey = () => randomUUID();
export const runLabel = `FINAL-${Date.now()}-${randomUUID().slice(0,8)}`;
export async function mainSnapshot() {
  if (process.env.CI === 'true') return { scope: 'CI_NO_MAIN_DATABASE' };
  const c = await connect(db.SOURCE);
  try { return { scope: 'LOCAL_MAIN', data: await db.snapshot(c), schema: await db.schema(c) }; }
  finally { await c.end(); }
}
export const baselineFile = path.resolve('.cache/main-integrity-baseline.json');
