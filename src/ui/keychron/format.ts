import {effectiveKeyConfig, HE_PROFILE_NAME_MAX, HeMode, type HeProfile, type HeTravelSettings} from '@/keychron/protocol';

/** 0.1 mm units as text, e.g. 25 -> "2,5 mm". */
export const formatMm = (units: number) => `${(units / 10).toLocaleString('tr-TR', {minimumFractionDigits: 1, maximumFractionDigits: 1})} mm`;

/** Seconds as a short Turkish duration: "30 sn", "10 dk", "1 sa 30 dk". */
export const formatDuration = (seconds: number) => {
  if (seconds < 60) return `${seconds} sn`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h ? `${h} sa` : '', m ? `${m} dk` : '', s ? `${s} sn` : ''].filter(Boolean).join(' ');
};

/** Returns an error text for a profile name, or null when it is fine. */
export const profileNameError = (name: string): string | null => {
  const trimmed = name.trim();
  if (!trimmed) return 'Ad boş olamaz.';
  if (new TextEncoder().encode(trimmed).length > HE_PROFILE_NAME_MAX) return `Ad en fazla ${HE_PROFILE_NAME_MAX} bayt olabilir (Türkçe harfler 2 bayt sayılır).`;
  return null;
};

/** What a key without overrides would use. */
export const effectiveGlobal = (profile: HeProfile): HeTravelSettings => ({
  mode: profile.global.mode,
  actuation: profile.global.actuation,
  sensitivity: profile.global.sensitivity,
  releaseSensitivity: profile.global.releaseSensitivity || profile.global.sensitivity,
});

export type KeyMark = 'advanced' | 'override' | null;

/** Whether a key uses an advanced mode, or settings that differ from the profile's global ones. */
export const keyMark = (profile: HeProfile, row: number, col: number): KeyMark => {
  const key = profile.keys[row]?.[col];
  if (!key) return null;
  if (key.advMode) return 'advanced';
  const g = effectiveGlobal(profile);
  const e = effectiveKeyConfig(profile, row, col);
  return e.mode !== g.mode || e.actuation !== g.actuation || e.sensitivity !== g.sensitivity || e.releaseSensitivity !== g.releaseSensitivity ? 'override' : null;
};

/**
 * Turns the values shown in the key editor into what is stored on a key:
 * fields equal to the global value stay "inherit" (0) so later global changes still apply.
 */
export const toKeyOverride = (draft: HeTravelSettings, profile: HeProfile): HeTravelSettings => {
  const g = effectiveGlobal(profile);
  const mode = draft.mode === g.mode ? HeMode.Global : draft.mode;
  const rapid = (draft.mode || g.mode) === HeMode.Rapid;
  return {
    mode,
    actuation: draft.actuation === g.actuation ? 0 : draft.actuation,
    // Sensitivities only matter in Rapid Trigger; leave them inherited otherwise.
    sensitivity: !rapid || draft.sensitivity === g.sensitivity ? 0 : draft.sensitivity,
    releaseSensitivity: !rapid || draft.releaseSensitivity === g.releaseSensitivity ? 0 : draft.releaseSensitivity,
  };
};
