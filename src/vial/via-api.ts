import {ViaApi, type MatrixSize} from '@/via/api';
import type {ViaChannel} from '@/via/transport';
import {VialError, type VialClient} from './client';
import {VialProtocol} from './protocol';

/**
 * The VIA api as a Vial board needs it (vial-qmk quantum/via.c):
 * - encoders go through vial_get/set_encoder (VIA's 0x14/0x15 are not handled);
 * - macro buffer writes are ignored while locked, but macro reset is not, so a
 *   locked board would lose its macros: writes are refused up front;
 * - QK_BOOT is only stored while unlocked;
 * - the switch matrix is hidden while locked (protocol 3+);
 * - bootloader jump and EEPROM reset are never sent.
 */
export class VialViaApi extends ViaApi {
  constructor(
    channel: ViaChannel,
    readonly vial: VialClient,
  ) {
    super(channel);
  }

  override async getEncoder(layer: number, encoder: number, clockwise: boolean): Promise<number> {
    const [ccw, cw] = await this.vial.getEncoder(layer, encoder);
    return clockwise ? cw : ccw;
  }

  override async setEncoder(layer: number, encoder: number, clockwise: boolean, keycode: number) {
    await this.vial.setEncoder(layer, encoder, clockwise, keycode);
  }

  override async setKeycode(layer: number, row: number, col: number, keycode: number) {
    await this.vial.guardKeycodes([keycode], 'Tuşa QK_BOOT atamak');
    await super.setKeycode(layer, row, col, keycode);
  }

  override async writeKeymap(keymap: number[][], matrix: MatrixSize, protocol: number) {
    await this.vial.guardKeycodes(keymap.flat(), 'Tuş haritasına QK_BOOT yazmak');
    await super.writeKeymap(keymap, matrix, protocol);
  }

  override async setKeymapBuffer(offset: number, bytes: number[]) {
    if (this.vial.unlockInProgress) throw new VialError('Kilit açma sürüyor; önce tamamlanmalı.');
    await super.setKeymapBuffer(offset, bytes);
  }

  override async resetKeymap() {
    if (this.vial.unlockInProgress) throw new VialError('Kilit açma sürüyor; önce tamamlanmalı.');
    await super.resetKeymap();
  }

  override async setLayoutOptions(value: number) {
    if (this.vial.unlockInProgress) throw new VialError('Kilit açma sürüyor; önce tamamlanmalı.');
    await super.setLayoutOptions(value);
  }

  override async writeMacroBuffer(data: number[], bufferSize: number) {
    await this.vial.requireUnlocked('Makroları yazmak');
    await super.writeMacroBuffer(data, bufferSize);
  }

  override async resetMacros() {
    await this.vial.requireUnlocked('Makroları silmek');
    await super.resetMacros();
  }

  override async getMatrixState(matrix: MatrixSize, protocol: number): Promise<number[]> {
    if (this.vial.protocol >= VialProtocol.MatrixTester && !this.vial.unlocked) {
      throw new VialError('Tuş testi için klavyenin kilidini açmak gerekiyor.');
    }
    return super.getMatrixState(matrix, protocol);
  }

  override async jumpToBootloader() {
    throw new VialError('Vial klavyelerde bootloader komutu bu uygulamadan gönderilmez.');
  }

  override async eepromReset() {
    throw new VialError('Vial klavyelerde EEPROM sıfırlama bu uygulamadan gönderilmez.');
  }
}
