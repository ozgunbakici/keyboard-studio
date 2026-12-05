import {useEffect, useRef, useState} from 'react';

/**
 * Range input that shows changes while dragging but calls `onCommit` only when
 * the drag ends (the native `change` event: pointer release, key press, or fill).
 */
export const CommitSlider = ({
  value,
  min,
  max,
  onCommit,
  label,
  format,
  disabled,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  label: string;
  format: (value: number) => string;
  disabled?: boolean;
}) => {
  const [draft, setDraft] = useState<number | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const done = () => {
      const next = Number(input.value);
      setDraft(null);
      commit.current(next);
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);

  const shown = draft ?? value;
  return (
    <div className="flex w-full items-center gap-3">
      <input
        ref={ref}
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={shown}
        disabled={disabled}
        onChange={(event) => setDraft(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer disabled:opacity-40"
      />
      <span className="w-16 shrink-0 text-right font-mono text-xs text-muted tabular-nums">{format(shown)}</span>
    </div>
  );
};
