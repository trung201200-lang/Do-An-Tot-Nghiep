import { test, expect } from '@playwright/test';

import { apiURL, baseURL } from './support.mjs';

test('TC01 - Backend API Health', async ({ request }) => {
  const response = await request.get(
    `${apiURL}/api/health`
  );

  expect(response.status()).toBe(200);
  expect((await response.json()).success).toBe(true);
});

test('TC02 - MySQL Health', async ({ request }) => {
  const response = await request.get(
    `${apiURL}/api/health/db`
  );

  expect(response.status()).toBe(200);
  expect((await response.json()).success).toBe(true);
});

test('TC03 - Website Login Page', async ({ page }) => {
  const response = await page.goto(
    baseURL
  );

  expect(response.status()).toBe(200);

  await expect(page.locator('#email')).toBeVisible();
  await expect(page.locator('#password')).toBeVisible();
  await expect(page.locator('.login-submit')).toBeVisible();

  await page.screenshot({
    path: test.info().outputPath('login-page.png')
  });
});
