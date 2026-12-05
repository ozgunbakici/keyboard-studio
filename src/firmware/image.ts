import {vendorProductId} from '@/lib/bytes';
import {FirmwareError} from './errors';
import {parseIntelHex} from './intel-hex';

export type FirmwareImage = {
  name: string;
  /** Flash contents from address 0; unused bytes are 0xFF. */
  data: Uint8Array;
  /** Highest used address + 1. */
  size: number;
  /** SHA-256 (hex) of the source file bytes. */
  sha256: string;
};

export type BuiltinFirmware = {
  id: 'wt60-h1-mousekey' | 'wt60-h1-stock' | 'wt60-h1-osdetect';
  title: string;
  description: string;
  /** File name under public/firmware. */
  file: string;
  sha256: string;
  keyboard: string;
  vendorProductId: number;
  /** VIA firmware version the image reports, when it is known to differ from stock. */
  viaFirmwareVersion?: number;
};

export const builtinFirmware: BuiltinFirmware[] = [
  {
    id: 'wt60-h1-mousekey',
    title: 'WT60-H1 VIA, fare tuşları açık',
    description:
      'Standart VIA firmware’i, yalnızca fare tuşları (Mouse keys) açık. Fare sekmesinden atanan tuşlar çalışır; VIA ve Klavye Stüdyo klavyeyi yine tanır.',
    file: 'wilba_tech_wt60_h1_via_mousekey.hex',
    sha256: '3dea77ee5a8b6c252b86fb37b03946cf7824db7b1df936a0fba3e86a9538cad9',
    keyboard: 'wilba.tech WT60-H1',
    vendorProductId: vendorProductId(0x6582, 0x0024),
    viaFirmwareVersion: 0x4b530001,
  },
  {
    id: 'wt60-h1-stock',
    title: 'WT60-H1 VIA, standart',
    description: 'Aynı kaynaktan derlenmiş, fare tuşları kapalı standart VIA firmware’i. Eski hâline dönmek için.',
    file: 'wilba_tech_wt60_h1_via_stock.hex',
    sha256: '4ab3486dd3300dfbbda7a80544e632b90c13a20ecac00a866c3f8e294cd69244',
    keyboard: 'wilba.tech WT60-H1',
    vendorProductId: vendorProductId(0x6582, 0x0024),
  },
  {
    id: 'wt60-h1-osdetect',
    title: 'WT60-H1 VIA, Mac’te Alt/Cmd otomatik değişir (fare tuşlarıyla)',
    description:
      'Fare tuşları açık VIA firmware’i. Klavye bir Mac’e takılınca sol/sağ Alt ile sol/sağ Cmd (GUI) yer değiştirir; Windows ve Linux’ta hiçbir şey değişmez. Ayar kalıcı değildir, her takışta yeniden belirlenir.',
    file: 'wilba_tech_wt60_h1_via_osdetect.hex',
    sha256: '30875691083077347f94bdc8b684a0aa4f1231bc852538db4a0a027213e85768',
    keyboard: 'wilba.tech WT60-H1',
    vendorProductId: vendorProductId(0x6582, 0x0024),
    viaFirmwareVersion: 0x4b530002,
  },
];

/** Upper bound for a user-selected HEX file (a full 32 KB image is ~90 KB). */
const MAX_HEX_FILE = 4 * 1024 * 1024;

export const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

const imageFromBytes = async (name: string, bytes: Uint8Array): Promise<FirmwareImage> => {
  const sha256 = await sha256Hex(bytes);
  const {data, size} = parseIntelHex(new TextDecoder().decode(bytes));
  return {name, data, size, sha256};
};

export const loadBuiltinFirmware = async (fw: BuiltinFirmware): Promise<FirmwareImage> => {
  let bytes: Uint8Array;
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}firmware/${fw.file}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new FirmwareError('download', 'Firmware dosyası indirilemedi. İnternet bağlantını kontrol edip yeniden dene.');
  }
  if ((await sha256Hex(bytes)) !== fw.sha256) {
    throw new FirmwareError('download', 'İndirilen firmware dosyası beklenenle aynı değil (SHA-256 tutmuyor). Sayfayı yenileyip yeniden dene.');
  }
  return imageFromBytes(fw.file, bytes);
};

export const loadFirmwareFile = async (file: File): Promise<FirmwareImage> => {
  if (!/\.hex$/i.test(file.name)) {
    throw new FirmwareError('hex', 'Yalnızca .hex uzantılı (Intel HEX) firmware dosyaları yüklenebilir.');
  }
  if (file.size > MAX_HEX_FILE) {
    throw new FirmwareError('hex', 'Dosya bir klavye firmware’i için fazla büyük.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return imageFromBytes(file.name, bytes);
};
