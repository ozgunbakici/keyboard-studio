export type FirmwareErrorCode =
  | 'unsupported'
  | 'cancelled'
  | 'access'
  | 'signature'
  | 'hex'
  | 'too-large'
  | 'download'
  | 'write'
  | 'verify';

/** Error with a user-facing Turkish message and a machine-readable code. */
export class FirmwareError extends Error {
  readonly code: FirmwareErrorCode;

  constructor(code: FirmwareErrorCode, message: string) {
    super(message);
    this.name = 'FirmwareError';
    this.code = code;
  }
}

export const accessMessage =
  'Klavyenin yükleyicisine (bootloader) erişilemedi. Windows’ta tarayıcının erişebilmesi için Zadig ile ' +
  '“ATmega32U4 DFU” aygıtına WinUSB sürücüsü kurulmalı. Linux’ta 03eb:2ff4 için bir udev kuralı gerekir. ' +
  'QMK Toolbox gibi başka bir program aygıtı kullanıyorsa kapat ve yeniden dene.';
