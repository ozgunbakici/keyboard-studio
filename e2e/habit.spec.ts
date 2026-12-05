import {expect, test, type Page} from '@playwright/test';

const seed = (page: Page, records: {at: number; minutes: number; wpm: number; accuracy: number}[]) =>
  page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('klavye-studio');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('typing', 'readwrite');
          const store = tx.objectStore('typing');
          for (const r of rows) {
            store.add({at: r.at, kind: 'practice', source: 'tr-words', label: 'Pratik', durationMs: r.minutes * 60000, wpm: r.wpm, raw: r.wpm, accuracy: r.accuracy, chars: Math.round(r.minutes * r.wpm * 5), errors: 0, keys: {}});
          }
          tx.oncomplete = () => resolve();
        };
      }),
    records,
  );

test('daily goal, streak and the weekly card follow the history', async ({page}) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Yazı antrenmanı'}).click();
  await expect(page.getByRole('heading', {name: 'F ve J'})).toBeVisible();
  const day = (back: number, hour = 12) => {
    const d = new Date();
    d.setDate(d.getDate() - back);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  // Today 6 min, the two days before 12 min each (streak 2 while today is unfinished), one run in the week before.
  await seed(page, [
    {at: day(0, 0) + 60000, minutes: 6, wpm: 40, accuracy: 0.96},
    {at: day(1), minutes: 12, wpm: 30, accuracy: 0.9},
    {at: day(2), minutes: 12, wpm: 30, accuracy: 0.9},
    {at: day(9), minutes: 10, wpm: 20, accuracy: 0.8},
  ]);
  await page.reload();
  await page.getByRole('button', {name: 'Yazı antrenmanı'}).click();

  const indicator = page.getByRole('button', {name: /Günlük hedef/});
  await expect(indicator).toHaveAttribute('aria-label', 'Günlük hedef: Bugün 6/10 dk, 2 gün seri');
  await indicator.click();
  await page.getByRole('radio', {name: '5 dk', exact: true}).click();
  await expect(indicator).toHaveAttribute('aria-label', 'Günlük hedef: Bugün 6/5 dk, 3 gün seri');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('radiogroup', {name: /Günlük hedef/})).toHaveCount(0);

  await page.getByRole('tab', {name: /İstatistik/}).click();
  const card = page.getByRole('region', {name: 'Bu hafta'});
  await expect(card).toBeVisible();
  const stats = card.getByTestId('week-stat');
  await expect(stats.nth(0)).toContainText('30 dk');
  await expect(stats.nth(0)).toContainText('▲ 20 dk');
  await expect(stats.nth(1)).toContainText('▲');
  await expect(stats.nth(3)).toContainText('3 gün');
});
