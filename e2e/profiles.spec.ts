import {expect, test, type Page} from '@playwright/test';

const openDemo = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByLabel('Klavye düzeni').selectOption('tr-q');
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
};

const key = (page: Page, row: number, col: number) => page.locator(`[data-row="${row}"][data-col="${col}"]`).first();
const menuButton = (page: Page) => page.getByRole('button', {name: /^Profil(:|$)/});

const setQToLayer2 = async (page: Page) => {
  await key(page, 2, 1).click();
  await page.getByRole('tab', {name: 'Katmanlar'}).click();
  await page.getByRole('button', {name: /^MO 2/}).first().click();
  await expect(key(page, 2, 1)).toHaveAttribute('aria-label', /Katman 2/);
};

const saveAs = async (page: Page, name: string) => {
  await menuButton(page).click();
  await page.getByLabel('Profil adı').fill(name);
  await page.getByRole('button', {name: 'Şu anki düzeni kaydet'}).click();
  await expect(menuButton(page)).toHaveAccessibleName(`Profil: ${name}`);
};

const switchTo = async (page: Page, name: string, confirmLabel = 'Profile geç') => {
  if (!(await page.getByRole('radiogroup', {name: 'Profiller'}).isVisible())) await menuButton(page).click();
  await page.getByRole('radio', {name: new RegExp(`^${name}`)}).click();
  await page.getByRole('dialog').getByRole('button', {name: confirmLabel}).click();
  await expect(menuButton(page)).toHaveAccessibleName(`Profil: ${name}`);
};

test('saves named profiles, marks changes and switches between them', async ({page}) => {
  await openDemo(page);
  await expect(menuButton(page)).toHaveAccessibleName('Profil');

  await saveAs(page, 'Python');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('profile-changed')).toHaveCount(0);

  // A changed key marks the profile as changed; applying it again restores the key.
  await setQToLayer2(page);
  await expect(menuButton(page)).toHaveAccessibleName('Profil: Python (değişti)');
  await expect(page.getByTestId('profile-changed')).toBeVisible();
  await switchTo(page, 'Python', 'Profile dön');
  await expect(key(page, 2, 1)).toHaveAttribute('aria-label', /^Q /);
  await expect(page.getByTestId('profile-changed')).toHaveCount(0);

  // A second profile, then back and forth.
  await setQToLayer2(page);
  await saveAs(page, 'Java');
  await expect(page.getByRole('radio', {name: /^Java/})).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', {name: /^Python/})).toHaveAttribute('aria-checked', 'false');
  await switchTo(page, 'Python');
  await expect(key(page, 2, 1)).toHaveAttribute('aria-label', /^Q /);
  await switchTo(page, 'Java');
  await expect(key(page, 2, 1)).toHaveAttribute('aria-label', /Katman 2/);

  // Saving under a taken name asks before replacing it.
  await key(page, 2, 5).click();
  await page.getByRole('tab', {name: 'Katmanlar'}).click();
  await page.getByRole('button', {name: /^MO 3/}).first().click();
  await expect(menuButton(page)).toHaveAccessibleName('Profil: Java (değişti)');
  await menuButton(page).click();
  await page.getByLabel('Profil adı').fill('python');
  await page.getByRole('button', {name: 'Şu anki düzeni kaydet'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Üzerine yaz'}).click();
  await expect(menuButton(page)).toHaveAccessibleName('Profil: Python');

  // The backups pane lists the profiles apart from the plain backups.
  await menuButton(page).click();
  await page.getByRole('button', {name: 'Profilleri yönet'}).click();
  const section = page.getByRole('region', {name: 'Profiller'});
  await expect(section.locator('[data-profile]')).toHaveCount(2);
  await expect(section.locator('[data-profile="Python"]')).toContainText('etkin');
  await expect(section.locator('[data-profile="Java"]')).toBeVisible();
  await expect(page.getByText(/profiline geçmeden önce/).first()).toBeVisible();

  // Rename Java, then turn a plain backup into a profile.
  await section.locator('[data-profile="Java"]').getByRole('button', {name: 'Yeniden adlandır'}).click();
  await page.getByRole('dialog').getByLabel('Profil adı').fill('Oyun');
  await page.getByRole('dialog').getByRole('button', {name: 'Kaydet'}).click();
  await expect(section.locator('[data-profile="Oyun"]')).toBeVisible();
  await expect(section.locator('[data-profile="Java"]')).toHaveCount(0);

  await page.getByPlaceholder('Yedek adı').fill('Kod düzeni');
  await page.getByRole('button', {name: 'Yedek al'}).click();
  await page.getByRole('listitem').filter({hasText: 'Kod düzeni'}).getByRole('button', {name: 'Profil yap'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Profil yap'}).click();
  await expect(section.locator('[data-profile]')).toHaveCount(3);
  await expect(section.locator('[data-profile="Kod düzeni"]')).toBeVisible();
});

test('the profile menu fits a phone screen', async ({page}) => {
  await openDemo(page);
  await page.setViewportSize({width: 390, height: 800});
  await menuButton(page).click();
  const input = page.getByLabel('Profil adı');
  await expect(input).toBeVisible();
  const box = (await input.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
