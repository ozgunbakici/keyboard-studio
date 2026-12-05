import {parseDefinition, type AnyDefinition, type DefinitionVersion} from '@/definitions/parse';

// A Vial board carries its vial.json, minified and xz-compressed
// (vial-qmk util/vial_generate_definition.py: lzma.compress, which writes
// the .xz container with a CRC64 check).

export class VialDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VialDefinitionError';
  }
}

type XzModule = {XzReadableStream: new (input: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>};

/** The decoder (a small WebAssembly build of xz-embedded) is only loaded when a Vial board connects. */
const loadXz = async (): Promise<XzModule> => {
  const mod = (await import('xz-decompress')) as unknown as Partial<XzModule> & {default?: Partial<XzModule>};
  const XzReadableStream = mod.XzReadableStream ?? mod.default?.XzReadableStream;
  if (!XzReadableStream) throw new VialDefinitionError('xz çözücü yüklenemedi');
  return {XzReadableStream};
};

const DECOMPRESS_TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 4 * 1024 * 1024;

/** Decompresses an .xz blob. Rejects on corrupt or truncated data. */
export const decompressXz = async (compressed: Uint8Array): Promise<Uint8Array> => {
  const {XzReadableStream} = await loadXz();
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(compressed);
      controller.close();
    },
  });
  const reader = new XzReadableStream(input).getReader();
  const read = async () => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
      if (total > MAX_JSON_BYTES) throw new VialDefinitionError('Vial tanımı beklenenden çok büyük');
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new VialDefinitionError('Vial tanımı açılamadı (zaman aşımı)')), DECOMPRESS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(), timeout]);
  } catch (error) {
    if (error instanceof VialDefinitionError) throw error;
    throw new VialDefinitionError(`Vial tanımı açılamadı: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => undefined);
  }
};

/** Lighting values VIA's v2 schema accepts. VialRGB has its own protocol and is shown as "none" here. */
const VIA_V2_LIGHTING = new Set(['none', 'qmk_backlight', 'qmk_rgblight', 'qmk_backlight_rgblight', 'wt_rgb_backlight', 'wt_mono_backlight']);

const lightingFor = (value: unknown): unknown => {
  if (typeof value === 'string') return VIA_V2_LIGHTING.has(value) ? value : 'none';
  if (value && typeof value === 'object' && typeof (value as {extends?: unknown}).extends === 'string') {
    return VIA_V2_LIGHTING.has((value as {extends: string}).extends) ? value : 'none';
  }
  return 'none';
};

const hex4 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

export type VialDefinitionMeta = {
  /** The vial.json "vial" block (midi, vibl …), if any. */
  vial?: Record<string, unknown>;
  /** Lighting the definition asked for, when it is not a VIA one (e.g. "vialrgb"). */
  unsupportedLighting?: string;
  /** True when the layout options were dropped because VIA's reader rejected them. */
  droppedLayoutLabels?: boolean;
};

/**
 * Turns a vial.json into the VIA definition the rest of the app uses. vial.json
 * is VIA's v2 source format with optional name / ids and a few Vial-only keys,
 * so unknown keys are dropped and the USB ids of the connected board are used.
 */
export const normalizeVialDefinition = async (
  json: unknown,
  board: {vendorId: number; productId: number; productName: string},
): Promise<{definition: AnyDefinition; version: DefinitionVersion; meta: VialDefinitionMeta}> => {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new VialDefinitionError('Vial tanımı bir JSON nesnesi değil');
  const obj = json as Record<string, unknown>;
  const layouts = obj.layouts as Record<string, unknown> | undefined;
  const matrix = obj.matrix as Record<string, unknown> | undefined;
  if (!layouts || !Array.isArray(layouts.keymap)) throw new VialDefinitionError('Vial tanımında "layouts.keymap" yok');
  if (!matrix || typeof matrix.rows !== 'number' || typeof matrix.cols !== 'number') throw new VialDefinitionError('Vial tanımında "matrix" yok');

  const meta: VialDefinitionMeta = {};
  if (obj.vial && typeof obj.vial === 'object') meta.vial = obj.vial as Record<string, unknown>;
  const lighting = lightingFor(obj.lighting);
  if (lighting === 'none' && typeof obj.lighting === 'string' && obj.lighting !== 'none') meta.unsupportedLighting = obj.lighting;

  const source: Record<string, unknown> = {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : board.productName || 'Vial klavye',
    vendorId: hex4(board.vendorId),
    productId: hex4(board.productId),
    lighting,
    matrix: {rows: matrix.rows, cols: matrix.cols},
    layouts: layouts.labels ? {keymap: layouts.keymap, labels: layouts.labels} : {keymap: layouts.keymap},
  };
  if (Array.isArray(obj.customKeycodes)) source.customKeycodes = obj.customKeycodes;
  try {
    const {definition, version} = await parseDefinition(source);
    return {definition, version, meta};
  } catch (error) {
    // Vial accepts layout labels that VIA's reader rejects (e.g. a group with
    // no keys); the keymap is still usable without the layout options.
    if (!layouts.labels) throw error;
    const {definition, version} = await parseDefinition({...source, layouts: {keymap: layouts.keymap}});
    return {definition, version, meta: {...meta, droppedLayoutLabels: true}};
  }
};

/** Decompresses and parses the bytes read from the board. */
export const decodeVialDefinition = async (compressed: Uint8Array, board: {vendorId: number; productId: number; productName: string}) => {
  const raw = await decompressXz(compressed);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new VialDefinitionError('Vial tanımı geçerli bir JSON değil');
  }
  return {...(await normalizeVialDefinition(json, board)), json};
};
