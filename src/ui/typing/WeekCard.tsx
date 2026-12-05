import {weeklySummary, type WeekTotals} from '@/typing/habit';
import {useTyping} from '@/typing/store';
import {cx} from '@/ui/components/ui';

const dayNames = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const num = (v: number, digits = 0) => v.toLocaleString('tr-TR', {minimumFractionDigits: digits, maximumFractionDigits: digits});

// Turkish puts the percent sign first: %95,0.
const withUnit = (text: string, unit: string) => (unit === '%' ? `%${text}` : `${text}${unit}`);

const Stat = ({label, value, diff, unit, digits = 0}: {label: string; value: number | null; diff: number | null; unit: string; digits?: number}) => {
  const rounded = diff === null ? 0 : Number(diff.toFixed(digits));
  return (
    <div className="flex flex-col gap-0.5" data-testid="week-stat">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value === null ? '–' : withUnit(num(value, digits), unit)}</span>
      {diff !== null && (
        <span className={cx('text-xs font-medium', rounded > 0 ? 'text-success' : rounded < 0 ? 'text-danger' : 'text-faint')}>
          {rounded > 0 ? '▲' : rounded < 0 ? '▼' : '='} {withUnit(num(Math.abs(rounded), digits), unit)} geçen haftaya göre
        </span>
      )}
    </div>
  );
};

const change = (a: number | null, b: number | null, scale = 1) => (a === null || b === null ? null : (a - b) * scale);

/** Last 7 days against the 7 before: minutes, speed, accuracy, days practised, and a bar per day with the goal line. */
export const WeekCard = () => {
  const records = useTyping((s) => s.records);
  const goal = useTyping((s) => s.settings.dailyGoalMinutes);
  const {current, previous, strip} = weeklySummary(records);
  const prev: WeekTotals = previous;
  const top = Math.max(goal * 1.25, ...strip.map((d) => d.minutes));

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4" aria-label="Bu hafta">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Bu hafta</h3>
        <span className="text-xs text-faint">son 7 gün, bir önceki 7 günle karşılaştırılır</span>
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Çalışma süresi" value={current.minutes} diff={change(current.minutes, prev.minutes)} unit=" dk" />
        <Stat label="Ortalama hız" value={current.wpm} diff={change(current.wpm, prev.wpm)} unit=" WPM" digits={1} />
        <Stat label="Doğruluk" value={current.accuracy === null ? null : current.accuracy * 100} diff={change(current.accuracy, prev.accuracy, 100)} unit="%" digits={1} />
        <Stat label="Çalışılan gün" value={current.days} diff={current.days - prev.days} unit=" gün" />
      </div>
      <div className="relative flex h-28 items-end gap-2 sm:gap-3" role="img" aria-label={`Son 7 günün çalışma süreleri, günlük hedef ${goal} dk`}>
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-accent/60" style={{bottom: `calc(1.25rem + (100% - 1.25rem) * ${goal / top})`}} aria-hidden />
        {strip.map((d) => (
          <div key={d.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${new Date(d.key + 'T12:00').toLocaleDateString('tr-TR', {day: 'numeric', month: 'long'})}: ${num(d.minutes, 1)} dk`}>
            <div className="flex w-full flex-1 items-end">
              <div className={cx('w-full rounded-t', d.minutes >= goal ? 'bg-success' : 'bg-accent/70')} style={{height: `${Math.max(d.minutes ? 3 : 0, (d.minutes / top) * 100)}%`}} />
            </div>
            <span className={cx('text-[11px]', d.today ? 'font-semibold text-fg' : 'text-faint')}>{dayNames[d.weekday]}</span>
          </div>
        ))}
      </div>
    </section>
  );
};
