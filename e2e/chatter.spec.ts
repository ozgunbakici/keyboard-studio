import {expect, test, type Page} from '@playwright/test';

const openTester = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await page.getByRole('button', {name: /Tuş testi/}).click();
  await page.getByRole('switch', {name: 'Chatter testi'}).click();
};

test('fast release-press pairs are flagged, slow presses are not', async ({page}) => {
  await openTester(page);
  await expect(page.getByText('Şimdilik şüpheli tuş yok')).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(40);
    await page.keyboard.up('KeyA');
    await page.waitForTimeout(250);
  }
  await expect(page.getByTestId('chatter-item')).toHaveCount(0);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down('KeyS');
    await page.keyboard.up('KeyS');
    await page.waitForTimeout(10);
    await page.keyboard.down('KeyS');
    await page.keyboard.up('KeyS');
    await page.waitForTimeout(300);
  }
  const items = page.getByTestId('chatter-item');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('S');
  await expect(items.first()).toContainText('6 basış');
  await page.getByRole('button', {name: 'Chatter sayaçlarını sıfırla'}).click();
  await expect(items).toHaveCount(0);
});
