import { test, expect } from '@playwright/test';

test('TC00 - Playwright environment', async ({ page }) => {
  await page.setContent(`
    <h1>IT Helpdesk AI RAG</h1>
    <button id="check">Test system</button>
    <p id="result"></p>

    <script>
      document.getElementById('check').onclick = () => {
        document.getElementById('result').textContent =
          'Playwright PASS';
      };
    </script>
  `);

  await expect(page.locator('h1')).toHaveText(
    'IT Helpdesk AI RAG'
  );

  await page.locator('#check').click();

  await expect(page.locator('#result')).toHaveText(
    'Playwright PASS'
  );

  await page.screenshot({
    path: test.info().outputPath('environment-pass.png')
  });
});
