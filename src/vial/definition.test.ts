import {describe, expect, it} from 'vitest';
import {vialDemoDefinitionBytes} from '@/emulator/vial-demo';
import demoJson from '@/emulator/vial-demo-40.json';
import {decodeVialDefinition, decompressXz, normalizeVialDefinition, VialDefinitionError} from './definition';

const board = {vendorId: 0x4b53, productId: 0x0040, productName: 'Demo'};

describe('Vial definition', () => {
  it('the demo fixture is the minified, xz-compressed vial-demo-40.json', async () => {
    const bytes = vialDemoDefinitionBytes();
    // .xz magic (FD 37 7A 58 5A 00) as written by lzma.compress / xz.
    expect(Array.from(bytes.slice(0, 6))).toEqual([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);
    const json = new TextDecoder().decode(await decompressXz(bytes));
    // Python's json.dumps (as in vial_generate_definition.py) escapes non-ASCII, so compare parsed.
    expect(JSON.parse(json)).toEqual(demoJson);
    expect(json).not.toMatch(/\n|": /);
  });

  it('decodes the board bytes into a VIA definition with the board ids', async () => {
    const {definition, version, json} = await decodeVialDefinition(vialDemoDefinitionBytes(), board);
    expect(version).toBe('v2');
    expect(definition.vendorProductId).toBe(0x4b530040);
    expect(definition.name).toBe('Klavye Stüdyo Vial 40');
    expect(definition.matrix).toEqual({rows: 4, cols: 12});
    expect(definition.layouts.keys).toHaveLength(45);
    expect((json as {name: string}).name).toBe('Klavye Stüdyo Vial 40');
  });

  it('fills in what vial.json may leave out and drops Vial-only keys', async () => {
    // Shaped like akko/top40: no name or ids, VialRGB lighting, a "vial" block.
    const {definition, meta} = await normalizeVialDefinition(
      {
        lighting: 'vialrgb',
        matrix: {rows: 1, cols: 2},
        layouts: {keymap: [['0,0', '0,1']]},
        vial: {midi: 'basic'},
        keycodes: ['qmk_lighting'],
      },
      {vendorId: 0x1234, productId: 0x5678, productName: 'Top40'},
    );
    expect(definition.name).toBe('Top40');
    expect(definition.vendorProductId).toBe(0x12345678);
    expect((definition as {lighting?: unknown}).lighting).toBe('none');
    expect(meta).toEqual({vial: {midi: 'basic'}, unsupportedLighting: 'vialrgb'});
  });

  it('keeps the keymap when VIA rejects layout labels Vial accepts', async () => {
    // kprepublic/bm40hsrgb ships labels for a layout option no key uses.
    const {definition, meta} = await normalizeVialDefinition(
      {name: 'BM40', lighting: 'qmk_rgblight', matrix: {rows: 1, cols: 2}, layouts: {labels: [['MIT Layout']], keymap: [['0,0', '0,1']]}},
      board,
    );
    expect(definition.layouts.keys).toHaveLength(2);
    expect(meta.droppedLayoutLabels).toBe(true);
  });

  it('rejects broken input with a Turkish message', async () => {
    await expect(decompressXz(new TextEncoder().encode('not xz data at all'))).rejects.toBeInstanceOf(VialDefinitionError);
    await expect(decompressXz(vialDemoDefinitionBytes().slice(0, 40))).rejects.toBeInstanceOf(VialDefinitionError);
    await expect(normalizeVialDefinition({matrix: {rows: 1, cols: 1}}, board)).rejects.toThrow(/layouts\.keymap/);
    await expect(normalizeVialDefinition([], board)).rejects.toBeInstanceOf(VialDefinitionError);
  });
});
