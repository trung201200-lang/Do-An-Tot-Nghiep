import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { baseURL, accountsPath } from './support.mjs';

const BASE_URL = baseURL;

const accounts = JSON.parse(
  readFileSync(
    accountsPath,
    'utf8'
  )
);

test.use({
  screenshot: 'off',
  video: 'off',
  trace: 'off'
});

async function openLogin(page) {
  await page.goto(BASE_URL);

  await expect(page.locator('#email')).toBeVisible();
  await expect(page.locator('#password')).toBeVisible();
  await expect(page.locator('.login-submit')).toBeEnabled();
}

async function submitLogin(page, account, password) {
  try {
    await page.locator('#email').fill(account.email);
    await page.locator('#password').fill(password);
  } catch { throw new Error('LOGIN_INPUT_FAILED'); }

  const responsePromise = page.waitForResponse(response =>
    response.url() === `${BASE_URL}/api/auth/login` &&
    response.request().method() === 'POST'
  );

  await page.locator('.login-submit').click();

  return await responsePromise;
}

async function verifyLogin(page, account) {
  await openLogin(page);

  const mePromise = page.waitForResponse(response =>
    response.url() === `${BASE_URL}/api/auth/me` &&
    response.request().method() === 'GET'
  );

  const response = await submitLogin(
    page,
    account,
    account.password
  );

  expect(response.ok(), 'Login API must succeed').toBe(true);

  const meResponse = await mePromise;

  expect(meResponse.ok(), 'Session verification must succeed').toBe(true);

  const me = await meResponse.json();

  expect(Number(me.user.id)).toBe(Number(account.id));
  expect(me.user.email).toBe(account.email);
  expect(me.user.role).toBe(account.role);

  await expect.poll(async () =>
    page.evaluate(() =>
      Boolean(sessionStorage.getItem('it_support_token'))
    )
  ).toBe(true);

  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.locator('.login-submit')).toHaveCount(0);
}

test('TC04 - EMPLOYEE login successfully', async ({ page }) => {
  await verifyLogin(page, accounts.employee);
});

test('TC05 - IT A login successfully', async ({ page }) => {
  await verifyLogin(page, accounts.itA);
});

test('TC06 - IT B login successfully', async ({ page }) => {
  await verifyLogin(page, accounts.itB);
});

test('TC07 - ADMIN login successfully', async ({ page }) => {
  await verifyLogin(page, accounts.admin);
});

test('TC08 - Reject incorrect password', async ({ page }) => {
  await openLogin(page);

  const response = await submitLogin(
    page,
    accounts.employee,
    accounts.employee.password + '-invalid'
  );

  expect([400, 401, 403]).toContain(response.status());

  await expect(page.locator('.login-submit')).toBeVisible();
  await expect(page.locator('.login-submit')).toBeEnabled();

  const data = await response.json();

  expect(typeof data.message).toBe('string');
  expect(data.message.length).toBeGreaterThan(0);

  await expect(
    page.locator('.login-card').getByText(data.message, { exact: true })
  ).toBeVisible();

  const hasToken = await page.evaluate(() =>
    Boolean(sessionStorage.getItem('it_support_token'))
  );

  expect(hasToken).toBe(false);
});
