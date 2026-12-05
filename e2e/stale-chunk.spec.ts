import {expect, test} from '@playwright/test';

// After a deploy, an open tab asks for chunk files that no longer exist; the app reloads once.
test('reloads once when a pane chunk is gone', async ({page}) => {
  let failed = false;
  await page.route(/\/assets\/SettingsPane-[^/]+\.js$/, (route) => {
    if (failed) return route.continue();
    failed = true;
    return route.fulfill({status: 404, body: ''});
  });
  await page.goto('/');
  let loads = 0;
  page.on('load', () => loads++);
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).first().click();
  // The reload lands on the start screen; Ayarlar now loads from the server.
  await expect.poll(() => loads).toBe(1);
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).first().click();
  await expect(page.getByRole('button', {name: /Demo klavyeyi aç/})).toBeVisible();
  expect(failed).toBe(true);
});
