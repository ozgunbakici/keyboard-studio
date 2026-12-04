import {expect, test, type Page} from '@playwright/test';

const openDemo = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
};

test('shows every layer as a card and returns to single mode on click', async ({page}) => {
  await openDemo(page);
  const tabs = await page.getByRole('tab', {name: /^\d+$/}).count();
  expect(tabs).toBeGreaterThan(1);

  await page.getByRole('radio', {name: 'Tümü'}).click();
  const cards = page.getByTestId('layer-card');
  await expect(cards).toHaveCount(tabs);
  await expect(page.getByRole('heading', {name: /^Katman 0/})).toBeVisible();
  // Layer tabs are gone in overview mode.
  await expect(page.getByRole('tablist', {name: 'Katmanlar'})).toHaveCount(0);

  await cards.nth(2).click();
  await expect(page.getByRole('radio', {name: 'Tek katman'})).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('tab', {name: '2', exact: true})).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('layer-card')).toHaveCount(0);
});

test('print button calls window.print and print media shows only the sheet', async ({page}) => {
  await openDemo(page);
  await page.getByRole('radio', {name: 'Tümü'}).click();
  await page.evaluate(() => {
    (window as any).printed = 0;
    window.print = () => {
      (window as any).printed++;
    };
  });
  await page.getByRole('button', {name: 'Yazdır'}).click();
  expect(await page.evaluate(() => (window as any).printed)).toBe(1);

  await page.emulateMedia({media: 'print'});
  await expect(page.getByRole('navigation', {name: 'Bölümler'})).toBeHidden();
  await expect(page.getByRole('button', {name: 'Yazdır'})).toBeHidden();
  await expect(page.getByTestId('layer-card').first()).toBeVisible();
  await expect(page.locator('#layer-sheet header')).toBeVisible();
  await expect(page.locator('#layer-sheet header')).toContainText('Klavye Stüdyo');
});
