import {expect, test} from '@playwright/test';

type VialState = {
  protocol: number;
  uid: string;
  unlocked: boolean;
  unlockKeys: {row: number; col: number}[];
  counts: Record<string, number>;
  settings: {supported: number[]; values: Record<string, number>};
  tapDances: {onTap: number}[];
  combos: {output: number}[];
  keyOverrides: {trigger: number}[];
};

type StudioWindow = Window & {
  __studio: {
    getState: () => {
      selectedId: string | null;
      sessions: Record<string, {vendorId: number; productId: number; protocol?: number; status: string}>;
      data: Record<string, {name: string; definitionSource: string; matrix: {rows: number; cols: number}; vial?: VialState}>;
    };
  };
};

test('opens the 40% Vial demo from the definition the board carries', async ({page}) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo Vial klavye/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  // 12 + 12 + 12 + 9 keys, drawn from the board's own vial.json (not in the VIA bundle).
  await expect(page.locator('[data-key-id]')).toHaveCount(45);
  await expect(page.getByText('Vial (klavyeden)')).toBeVisible();
  // Tap dance keys get their own legend.
  await expect(page.locator('[data-row="1"][data-col="0"]').first()).toHaveAttribute('aria-label', /^Tap dance 0/);
  // Its button goes away; the other demos stay available.
  await expect(page.getByRole('button', {name: /Demo Vial klavye/})).toHaveCount(0);
  await expect(page.getByRole('button', {name: /Demo klavyeyi aç/})).toBeVisible();

  const state = await page.waitForFunction(() => {
    const s = (window as unknown as StudioWindow).__studio.getState();
    const id = s.selectedId;
    const data = id ? s.data[id] : undefined;
    return data?.vial ? JSON.parse(JSON.stringify({session: s.sessions[id!], data})) : null;
  });
  const {session, data} = await state.jsonValue();
  expect(session).toMatchObject({vendorId: 0x4b53, productId: 0x0040, protocol: 9, status: 'ready'});
  expect(data).toMatchObject({name: 'Klavye Stüdyo Vial 40', definitionSource: 'vial', matrix: {rows: 4, cols: 12}});
  const vial: VialState = data.vial;
  expect(vial).toMatchObject({protocol: 6, uid: '4b535649414c3430', unlocked: false});
  expect(vial.unlockKeys).toEqual([
    {row: 1, col: 0},
    {row: 1, col: 11},
  ]);
  expect(vial.counts).toEqual({tapDance: 8, combo: 8, keyOverride: 8, altRepeatKey: 4});
  expect(vial.settings.supported).toHaveLength(17);
  expect(vial.settings.values['7']).toBe(200);
  expect(vial.tapDances[0].onTap).toBe(0x29);
  expect(vial.combos.filter((c) => c.output)).toHaveLength(3);
  expect(vial.keyOverrides[0].trigger).toBe(0x2a);
});
