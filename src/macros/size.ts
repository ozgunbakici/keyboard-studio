import {encodeVialMacros} from '@/vial/macros';
import {encodeMacro, encodeMacros, type Macro} from '@/via/macro-bytes';

/** Bytes one macro takes in the firmware buffer, terminator included; Vial boards use Vial's encoding. Throws like the encoders. */
export const macroByteSize = (macro: Macro, protocol: number, vialProtocol?: number) =>
  vialProtocol !== undefined ? encodeVialMacros([macro], vialProtocol).length : encodeMacro(macro, protocol).length + 1;

/** Bytes a whole macro list takes in the firmware buffer. */
export const macrosByteSize = (macros: Macro[], protocol: number, vialProtocol?: number) =>
  vialProtocol !== undefined ? encodeVialMacros(macros, vialProtocol).length : encodeMacros(macros, protocol).length;

/** Encoded bytes of one macro (for comparing macros). */
export const encodeMacroBytes = (macro: Macro, protocol: number, vialProtocol?: number) =>
  vialProtocol !== undefined ? encodeVialMacros([macro], vialProtocol) : encodeMacro(macro, protocol);
