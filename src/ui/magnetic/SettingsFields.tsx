import type {HeInfo, HeKeyPatch} from '@/he';
import type {HeCommon} from '@/state/he';
import {Toggle} from '@/ui/components/ui';
import {MmSlider} from './MmSlider';

const Row = ({label, children}: {label: string; children: React.ReactNode}) => (
  <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
    <span className="text-sm">{label}</span>
    {children}
  </div>
);

/** Controls for one set of settings; `onChange` gets only the field that was touched. */
export const SettingsFields = ({info, values, onChange, scope, perKey = false}: {info: HeInfo; values: HeCommon; onChange: (patch: HeKeyPatch) => void; scope: string; perKey?: boolean}) => {
  // Some boards keep continuous Rapid Trigger as one switch for the whole board.
  const continuous = info.continuousRapidTrigger && !(perKey && info.continuousRapidTriggerGlobal);
  const rt = values.rapidTrigger;
  const slider = {mmPerStep: info.mmPerStep};
  return (
    <div className="flex flex-col gap-3">
      <Row label="Basış noktası">
        <MmSlider {...slider} value={values.actuation} range={info.actuation} steps={info.actuationSteps} label={`${scope} basış noktası`} onCommit={(actuation) => onChange({actuation})} />
      </Row>
      <Row label="Rapid Trigger">
        <Toggle checked={rt.enabled} label={`${scope} Rapid Trigger`} onChange={(enabled) => onChange({rapidTrigger: {enabled}})} />
      </Row>
      {rt.enabled &&
        (info.separateSensitivity ? (
          <>
            <Row label="Basış hassasiyeti">
              <MmSlider {...slider} value={rt.press} range={info.sensitivity} steps={info.sensitivitySteps} label={`${scope} basış hassasiyeti`} onCommit={(press) => onChange({rapidTrigger: {press}})} />
            </Row>
            <Row label="Bırakış hassasiyeti">
              <MmSlider {...slider} value={rt.release} range={info.sensitivity} steps={info.sensitivitySteps} label={`${scope} bırakış hassasiyeti`} onCommit={(release) => onChange({rapidTrigger: {release}})} />
            </Row>
          </>
        ) : (
          <Row label="Hassasiyet">
            <MmSlider {...slider} value={rt.press} range={info.sensitivity} steps={info.sensitivitySteps} label={`${scope} hassasiyet`} onCommit={(v) => onChange({rapidTrigger: {press: v, release: v}})} />
          </Row>
        ))}
      {rt.enabled && continuous && (
        <Row label="Sürekli Rapid Trigger">
          <Toggle checked={rt.continuous} label={`${scope} sürekli Rapid Trigger`} onChange={(continuous) => onChange({rapidTrigger: {continuous}})} />
        </Row>
      )}
      {info.deadband && values.deadband && (
        <>
          {info.deadband.top && (
            <Row label="Üst ölü bölge">
              <MmSlider {...slider} value={values.deadband.top} range={{min: 0, max: info.deadband.max}} label={`${scope} üst ölü bölge`} onCommit={(top) => onChange({deadband: {top}})} />
            </Row>
          )}
          {info.deadband.bottom && (
            <Row label="Alt ölü bölge">
              <MmSlider {...slider} value={values.deadband.bottom} range={{min: 0, max: info.deadband.max}} label={`${scope} alt ölü bölge`} onCommit={(bottom) => onChange({deadband: {bottom}})} />
            </Row>
          )}
        </>
      )}
    </div>
  );
};
