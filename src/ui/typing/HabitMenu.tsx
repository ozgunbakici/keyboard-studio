import {Flame} from 'lucide-react';
import {habitStatus} from '@/typing/habit';
import {updateTypingSettings, useTyping} from '@/typing/store';
import {Button, cx} from '@/ui/components/ui';
import {usePopover} from '@/ui/typing/usePopover';

export const goalChoices = [5, 10, 15, 20, 30];

const R = 8;
const C = 2 * Math.PI * R;

/** Today's progress towards the daily goal as a ring, plus the streak; opens a small menu to change the goal. */
export const HabitMenu = () => {
  const records = useTyping((s) => s.records);
  const goal = useTyping((s) => s.settings.dailyGoalMinutes);
  const {open, setOpen, ref} = usePopover();
  const h = habitStatus(records, goal);
  const done = Math.floor(h.todayMinutes);
  const fraction = Math.min(1, h.todayMinutes / goal);
  const label = `Bugün ${done}/${goal} dk`;
  const streak = `${h.streak} gün`;

  return (
    <div ref={ref} className="relative shrink-0">
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Günlük hedef: ${label}, ${streak} seri`}
        aria-expanded={open}
        title="Günlük hedef: her gün en az bu kadar çalışırsan seri sürer"
        onClick={() => setOpen((o) => !o)}
        icon={
          <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden className="-rotate-90">
            <circle cx="10" cy="10" r={R} fill="none" strokeWidth="2.5" className="stroke-border-strong" />
            <circle cx="10" cy="10" r={R} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - fraction)} className={h.goalMet ? 'stroke-success' : 'stroke-accent'} />
          </svg>
        }
      >
        <span className="hidden sm:inline" data-testid="habit-today">{label}</span>
        <span className={cx('ml-1 inline-flex items-center gap-0.5', h.streak ? 'text-accent' : 'text-faint')} data-testid="habit-streak">
          <Flame size={14} />
          <span className="tabular-nums">{h.streak}<span className="hidden sm:inline"> gün</span></span>
        </span>
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-border bg-surface p-3 shadow-xl">
          <div className="mb-2 text-[13px] font-medium">Günlük hedef</div>
          <div role="radiogroup" aria-label="Günlük hedef (dakika)" className="flex flex-wrap gap-1.5">
            {goalChoices.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={goal === m}
                onClick={() => void updateTypingSettings({dailyGoalMinutes: m})}
                className={cx('rounded-md border px-2.5 py-1 text-[13px] font-medium', goal === m ? 'border-accent bg-accent-soft text-accent' : 'border-border text-muted hover:text-fg')}
              >
                {m} dk
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            Bugün {done} dk çalıştın{h.goalMet ? '; hedef tamam.' : `; hedefe ${Math.ceil(goal - h.todayMinutes)} dk kaldı.`}
          </p>
          <p className="mt-1 text-xs text-muted">Seri: {h.streak} gün · En uzun seri: {h.best} gün</p>
        </div>
      )}
    </div>
  );
};
