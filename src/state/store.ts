import {create} from 'zustand';
import type {AnyDefinition, DefinitionVersion} from '@/definitions/parse';
import type {DefinitionSource} from '@/definitions/repository';
import type {ResolvedMenu} from '@/definitions/menus';
import type {HostLayoutId} from '@/keycodes/host-layouts';
import type {BoardShape} from '@/typing/fingers';
import type {DebounceSettings, HeProfile, HeProfilesInfo, KeychronFeatures, NkroState, ReportRate, SnapClickEntry, WirelessLpm} from '@/keychron/protocol';
import type {Macro} from '@/via/macro-bytes';
import type {QmkSettings, UnlockProgress} from '@/vial/client';
import type {VialDefinitionMeta} from '@/vial/definition';
import type {DynamicCounts, MatrixKey, VialAltRepeatKey, VialCombo, VialFeatures, VialKeyOverride, VialTapDance} from '@/vial/protocol';

export type SessionStatus = 'connecting' | 'needs-definition' | 'loading' | 'ready' | 'error' | 'disconnected';

export type SessionInfo = {
  id: string;
  kind: 'webhid' | 'virtual';
  vendorId: number;
  productId: number;
  vendorProductId: number;
  productName: string;
  protocol?: number;
  keycodesVersion?: number;
  firmwareVersion?: number;
  status: SessionStatus;
  progress?: string;
  error?: string;
};

export type KeyboardData = {
  definition: AnyDefinition;
  definitionVersion: DefinitionVersion;
  /** 'vial': read from the board itself (Vial firmware carries its own definition). */
  definitionSource: DefinitionSource | 'vial';
  name: string;
  matrix: {rows: number; cols: number};
  layerCount: number;
  /** [layer][row * cols + col] */
  keymap: number[][];
  /** [layer][encoder] = [counter-clockwise, clockwise] */
  encoders: [number, number][][];
  encoderCount: number;
  /** Selected choice per layout option group. */
  layoutOptions: number[];
  macroCount: number;
  macroBufferSize: number;
  macroBytes: number[];
  macros: Macro[];
  menus: ResolvedMenu[];
  menuValues: Record<string, number[]>;
  /** Raw switch matrix is hidden on firmware built without VIA_INSECURE. */
  matrixTesterSupported: boolean;
  /** Keychron extensions (0xA0–0xA9); only set on VID 0x3434 boards that answer the probe. */
  keychron?: KeychronData;
  /** Vial extensions (0xFE commands); only set on boards that answer the Vial probe. */
  vial?: VialData;
};

/**
 * State of a Vial board (see src/vial/README.md). Keycodes use the board's
 * numbering (QMK 0.19+ from Vial protocol 6). Entry lists are as long as the
 * firmware's slot counts; an unused slot is all zeros.
 */
export type VialData = {
  /** Vial protocol version (6 for current vial-qmk). */
  protocol: number;
  /** Keyboard UID, 16 hex digits. */
  uid: string;
  /** Byte 12 of the keyboard id reply: bit 0 = VialRGB. */
  idFlags: number;
  /** Size of the xz-compressed definition read from the board. */
  definitionSize: number;
  definitionMeta: VialDefinitionMeta;
  /** Locked boards ignore macro writes, QK_BOOT and the switch matrix. */
  unlocked: boolean;
  /** The firmware is waiting for the unlock keys; it ignores VIA commands meanwhile. */
  unlockInProgress: boolean;
  /** Keys the user must hold to unlock (from the firmware). */
  unlockKeys: MatrixKey[];
  /** Progress while this app runs the unlock sequence. */
  unlock?: UnlockProgress;
  counts: DynamicCounts;
  features: VialFeatures;
  settings: QmkSettings;
  tapDances: VialTapDance[];
  combos: VialCombo[];
  keyOverrides: VialKeyOverride[];
  altRepeatKeys: VialAltRepeatKey[];
  /** First read error (Turkish), if a part could not be read. */
  error?: string;
};

/**
 * Settings read through Keychron's raw HID extensions. A field is undefined
 * when the board lacks the feature or it could not be read.
 */
export type KeychronData = {
  features: KeychronFeatures;
  /** True while the settings below are being read after the probe. */
  loading: boolean;
  debounce?: DebounceSettings;
  /** One entry per firmware slot (SNAP_CLICK_COUNT). */
  snapClick?: SnapClickEntry[];
  nkro?: NkroState;
  reportRate?: ReportRate;
  wirelessLpm?: WirelessLpm;
  /** Hall-effect profiles; `profiles` holds the ones read so far, by index. */
  he?: {info: HeProfilesInfo; profiles: Record<number, HeProfile>; error?: string};
  /** Last read error (Turkish), if a part could not be read. */
  error?: string;
};

export type Pane = 'keymap' | 'library' | 'lighting' | 'macros' | 'tester' | 'typing' | 'backups' | 'definitions' | 'firmware' | 'settings' | 'keychron' | 'magnetic' | 'vial';

export type KeySelection = {keyId: string; part: 'key' | 'ccw' | 'cw'} | null;

export type Toast = {id: number; kind: 'info' | 'success' | 'error'; text: string};

/** Photos that come with the app (see assets/backgrounds). */
export type PhotoId = 'sakura' | 'mordor';

export type Settings = {
  hostLayout: HostLayoutId;
  hostLayoutAuto: boolean;
  os: 'mac' | 'other';
  osAuto: boolean;
  /** Physical layout of the user's keyboards: the typing trainer draws it, and the Mac US variant follows it. */
  keyboardShape: BoardShape;
  theme: 'dark' | 'light' | 'system';
  /** Behind the app: plain colour, a photo that comes with the app, or a picture the user uploaded. */
  background: 'plain' | PhotoId | 'custom';
  /** How much the picture is darkened (or lightened in the light theme), 0–0.85. */
  backgroundDim: number;
  /** Blur of the picture in pixels. */
  backgroundBlur: number;
  /** Colours of the drawn keyboards; each photo has a set made for it. */
  keyTheme: 'default' | PhotoId;
  advanceSelection: boolean;
  blinkOnSelect: boolean;
  /** Rewrites library-bound keys for this computer's OS when a keyboard connects. */
  autoSync: boolean;
};

export type KeymapChange = {sessionId: string; layer: number; target: {row: number; col: number} | {encoder: number; cw: boolean}; before: number; after: number};

export type StudioState = {
  sessions: Record<string, SessionInfo>;
  data: Record<string, KeyboardData>;
  selectedId: string | null;
  pane: Pane;
  layer: number;
  selection: KeySelection;
  undo: KeymapChange[];
  redo: KeymapChange[];
  settings: Settings;
  toasts: Toast[];
  webHidSupported: boolean;
  /** Phone layout: the sidebar is a drawer that slides over the content. */
  navOpen: boolean;
};

export const defaultSettings: Settings = {
  hostLayout: 'us',
  hostLayoutAuto: true,
  os: 'other',
  osAuto: true,
  keyboardShape: 'ansi',
  theme: 'dark',
  background: 'plain',
  backgroundDim: 0.55,
  backgroundBlur: 0,
  keyTheme: 'default',
  advanceSelection: true,
  blinkOnSelect: true,
  autoSync: true,
};

export const useStudio = create<StudioState>(() => ({
  sessions: {},
  data: {},
  selectedId: null,
  pane: 'keymap',
  layer: 0,
  selection: null,
  undo: [],
  redo: [],
  settings: defaultSettings,
  toasts: [],
  webHidSupported: typeof navigator !== 'undefined' && 'hid' in navigator,
  navOpen: false,
}));

export const getState = () => useStudio.getState();
export const setState = useStudio.setState;

export const updateSession = (id: string, patch: Partial<SessionInfo>) =>
  setState((s) => (s.sessions[id] ? {sessions: {...s.sessions, [id]: {...s.sessions[id], ...patch}}} : {}));

export const updateData = (id: string, patch: Partial<KeyboardData> | ((data: KeyboardData) => Partial<KeyboardData>)) =>
  setState((s) => {
    const current = s.data[id];
    if (!current) return {};
    const next = typeof patch === 'function' ? patch(current) : patch;
    return {data: {...s.data, [id]: {...current, ...next}}};
  });

let toastId = 0;
export const toast = (text: string, kind: Toast['kind'] = 'info', timeoutMs = 4500) => {
  const id = ++toastId;
  setState((s) => ({toasts: [...s.toasts, {id, kind, text}]}));
  setTimeout(() => setState((s) => ({toasts: s.toasts.filter((t) => t.id !== id)})), timeoutMs);
};

export const useSelectedSession = () => useStudio((s) => (s.selectedId ? s.sessions[s.selectedId] : undefined));
export const useSelectedData = () => useStudio((s) => (s.selectedId ? s.data[s.selectedId] : undefined));
