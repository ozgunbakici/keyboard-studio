import {FirmwareError} from './errors';

/** Largest address accepted from a HEX file; far above any AVR keyboard. */
const MAX_ADDRESS = 0x100000;

const bad = (line: number, what: string) => new FirmwareError('hex', `Geçersiz HEX dosyası: ${line}. satırda ${what}.`);

/**
 * Parses an Intel HEX file. Returns the image from address 0 (gaps are 0xFF)
 * and its size (highest used address + 1). Record types 00, 01, 02 and 04 are
 * interpreted; start address records (03, 05) are ignored.
 */
export const parseIntelHex = (text: string): {data: Uint8Array; size: number} => {
  const chunks: {address: number; bytes: Uint8Array}[] = [];
  let base = 0;
  let size = 0;
  let ended = false;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length && !ended; i++) {
    const lineNo = i + 1;
    const line = lines[i].trim();
    if (line === '') continue;
    if (line[0] !== ':') throw bad(lineNo, '“:” ile başlamayan kayıt var');
    const hexPart = line.slice(1);
    if (hexPart.length < 10 || hexPart.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hexPart)) {
      throw bad(lineNo, 'bozuk kayıt var');
    }
    const record = new Uint8Array(hexPart.length / 2);
    for (let j = 0; j < record.length; j++) record[j] = parseInt(hexPart.slice(j * 2, j * 2 + 2), 16);

    const count = record[0];
    if (record.length !== count + 5) throw bad(lineNo, 'kayıt uzunluğu tutmuyor');
    const sum = record.reduce((acc, b) => (acc + b) & 0xff, 0);
    if (sum !== 0) throw bad(lineNo, 'sağlama toplamı (checksum) hatalı');

    const offset = (record[1] << 8) | record[2];
    const type = record[3];
    const payload = record.subarray(4, 4 + count);

    switch (type) {
      case 0x00: {
        const address = base + offset;
        if (address + count > MAX_ADDRESS) {
          throw new FirmwareError('too-large', 'HEX dosyası bu klavyenin belleğinin çok dışındaki adreslere yazıyor.');
        }
        chunks.push({address, bytes: payload});
        size = Math.max(size, address + count);
        break;
      }
      case 0x01:
        ended = true;
        break;
      case 0x02:
        if (count !== 2) throw bad(lineNo, 'segment adresi kaydı hatalı');
        base = ((payload[0] << 8) | payload[1]) * 16;
        break;
      case 0x04:
        if (count !== 2) throw bad(lineNo, 'doğrusal adres kaydı hatalı');
        base = ((payload[0] << 8) | payload[1]) * 0x10000;
        break;
      case 0x03:
      case 0x05:
        break;
      default:
        throw bad(lineNo, `bilinmeyen kayıt türü (${type.toString(16).padStart(2, '0')})`);
    }
  }

  if (!ended) throw new FirmwareError('hex', 'Geçersiz HEX dosyası: dosya eksik (bitiş kaydı yok).');
  if (size === 0) throw new FirmwareError('hex', 'Geçersiz HEX dosyası: içinde veri yok.');

  const data = new Uint8Array(size).fill(0xff);
  for (const chunk of chunks) data.set(chunk.bytes, chunk.address);
  return {data, size};
};
