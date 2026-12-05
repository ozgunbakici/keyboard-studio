import {expect, test} from '@playwright/test';

test('recording key presses fills the macro steps and saves to the keyboard', async ({page}) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await page.getByRole('button', {name: 'Makrolar'}).click();
  await page.getByRole('button', {name: 'Adımlar', exact: true}).click();

  await page.getByRole('button', {name: 'Kaydı başlat'}).click();
  await expect(page.getByText('Kaydediliyor… tuşlara bas')).toBeVisible();
  await page.keyboard.press('Control+c');
  await page.keyboard.type('ab');
  await page.keyboard.press('Escape'); // Esc is recorded, not a stop key
  await expect(page.getByText('Kaydediliyor… tuşlara bas')).toBeVisible();
  await page.getByRole('button', {name: 'Durdur'}).click();
  await expect(page.getByText('Kaydediliyor… tuşlara bas')).toBeHidden();

  // Ctrl down, C tap, Ctrl up is shown as one shortcut step, then A and B taps and Esc.
  const rows = page.locator('div.rounded-lg.border.bg-surface-2');
  await expect(rows.filter({hasText: 'Kısayol'})).toHaveCount(1);
  await expect(rows.filter({hasText: 'Kısayol'}).getByRole('checkbox', {name: 'Ctrl'})).toBeChecked();
  await expect(rows.filter({hasText: 'Kısayol'}).getByLabel('Tuş')).toHaveValue('6');
  const taps = rows.filter({hasText: 'Tuşa bas'});
  await expect(taps).toHaveCount(3);
  await expect(taps.nth(0).getByLabel('Tuş')).toHaveValue('4');
  await expect(taps.nth(1).getByLabel('Tuş')).toHaveValue('5');
  await expect(taps.nth(2).getByLabel('Tuş')).toHaveValue('41');

  await page.getByRole('button', {name: 'Klavyeye kaydet'}).click();
  await expect(page.getByRole('button', {name: 'Klavyeye kaydet'})).toBeDisabled();
  await page.getByRole('button', {name: 'Klavyeden yeniden oku'}).click();
  await page.getByRole('button', {name: 'Makrolar'}).click();
  // Reading back, plain letter taps may come back as text; the shortcut and Esc survive.
  const again = page.locator('div.rounded-lg.border.bg-surface-2');
  await expect(again.filter({hasText: 'Kısayol'}).getByRole('checkbox', {name: 'Ctrl'})).toBeChecked();
  await expect(again.filter({hasText: 'Tuşa bas'}).last().getByLabel('Tuş')).toHaveValue('41');
});
