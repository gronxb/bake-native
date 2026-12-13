import { Card } from '../components/ui/card';
import { days } from './projects';

export function Activity({ hours, total, shipped }: { hours: number[]; total: number; shipped: number }) {
  const max = Math.max(1, ...hours);
  return (
    <div className="flex flex-col gap-4 sm:flex-row">
      <Card className="flex-1 justify-between gap-4 rounded-2xl border-0 bg-primary p-5 text-primary-foreground lg:p-7">
        <p className="font-medium">Projects shipped</p>
        <p className="text-4xl font-semibold tracking-tight">
          {shipped} <span className="text-lg opacity-80">of {total}</span>
        </p>
        <div className="flex gap-1.5">
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={
                i < shipped
                  ? 'h-2 flex-1 rounded-full bg-primary-foreground'
                  : 'h-2 flex-1 rounded-full bg-primary-foreground/25'
              }
            />
          ))}
        </div>
      </Card>
      <Card className="flex-1 gap-3 rounded-2xl p-5 lg:px-7">
        <div className="flex items-center justify-between">
          <span className="font-medium">Weekly activity</span>
          <span className="font-semibold">{hours.reduce((n, h) => n + h, 0)} hours</span>
        </div>
        <div className="flex items-end gap-3">
          {hours.map((h, i) => (
            <div key={days[i]} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs font-medium">{h}</span>
              <div
                style={{ height: Math.max(3, Math.round((50 * h) / max)) }}
                className={'w-full rounded-md ' + (h === max ? 'bg-primary' : 'bg-[#baa6fa]')}
              />
              <span className="text-xs text-muted-foreground">{days[i]}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
