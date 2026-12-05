import {useEffect, useRef, useState} from 'react';
import {snapToStep, toMm, toRaw, type HeRange} from '@/he';

/** 1.5 -> "1,50 mm". */
export const formatMm = (mm: number) => `${mm.toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2})} mm`;

/**
 * Range input in mm. It shows changes while dragging and calls `onCommit` only
 * when the drag ends (native `change`). With `steps` the board only takes
 * those values, so the slider walks over the table.
 */
export const MmSlider = ({
  value,
  range,
  mmPerStep,
  steps,
  onCommit,
  label,
  disabled,
}: {
  value: number;
  range: HeRange;
  mmPerStep: number;
  steps?: number[];
  onCommit: (mm: number) => void;
  label: string;
  disabled?: boolean;
}) => {
  const [draft, setDraft] = useState<number | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const table = steps && steps.length > 1 ? steps : null;
  const toMmValue = (slider: number) => (table ? table[Math.round(slider)] : toMm(toRaw(slider, mmPerStep), mmPerStep));
  const toSlider = (mm: number) => (table ? table.indexOf(snapToStep(mm, table)) : mm);
  const convert = useRef(toMmValue);
  convert.current = toMmValue;

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const done = () => {
      const next = convert.current(Number(input.value));
      setDraft(null);
      commit.current(next);
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);

  const shown = draft ?? toSlider(value);
  return (
    <div className="flex w-full items-center gap-3">
      <input
        ref={ref}
        type="range"
        aria-label={label}
        min={table ? 0 : range.min}
        max={table ? table.length - 1 : range.max}
        step={table ? 1 : mmPerStep}
        value={shown}
        disabled={disabled}
        onChange={(event) => setDraft(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer disabled:opacity-40"
      />
      <span className="w-20 shrink-0 text-right font-mono text-xs text-muted tabular-nums">{formatMm(toMmValue(shown))}</span>
    </div>
  );
};
