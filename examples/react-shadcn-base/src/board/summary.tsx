import { ArrowUpRight } from 'lucide-react';
import { Card } from '../components/ui/card';
import { weeks } from '../collection/hours';
import { Mark } from './art';
import { projects } from './projects';

export function Summary({ shipped, report, wide }: { wide: boolean; shipped: number; report: () => void }) {
  return (
    <div className={wide ? 'flex gap-5' : 'flex flex-col'}>
      <Card
        className={
          wide
            ? 'flex-1 justify-between gap-5 bg-[#104f49] p-7 text-white ring-0'
            : 'gap-5 bg-[#104f49] p-5 text-white ring-0'
        }
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="mb-1 text-xs font-semibold tracking-widest text-[#b3efb5]">SPRINT 08</p>
            <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">Launch week</h1>
            <p role="status" className="mt-2 text-sm text-[#dcf8ed]">
              {shipped} of {projects.length} shipped
            </p>
          </div>
          <Mark wide={wide} />
        </div>
        <div aria-hidden="true" className="flex gap-1.5">
          {projects.map(({ name }, i) => (
            <div key={name} className={`h-2 flex-1 rounded-full ${i < shipped ? 'bg-[#b3efb5]' : 'bg-[#39726b]'}`} />
          ))}
        </div>
      </Card>
      {wide && (
        <div className="flex w-2/5">
          <HoursSummary report={report} />
        </div>
      )}
    </div>
  );
}
export function HoursSummary({ report }: { report: () => void }) {
  const hours = weeks[0];
  const total = hours.reduce((sum, d) => sum + d.hours, 0);
  return (
    <Card className="w-full justify-between gap-3 bg-[#eae4ff] p-6 ring-0">
      <button
        aria-label="View studio hours"
        onClick={report}
        className="flex items-center justify-between text-left text-sm font-medium text-[#493675]"
      >
        Studio hours <ArrowUpRight size={18} />
      </button>
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-1 text-[#3b2962]">
          <span className="text-4xl font-semibold tracking-tight">{total}h</span>
          <span className="text-xs">of 40 hours</span>
        </div>
        <div
          className="flex flex-1 items-end justify-end gap-2"
          role="img"
          aria-label={hours.map((row) => row.day + ' ' + row.hours + 'h').join(', ')}
        >
          {hours.map(({ day, hours }) => (
            <div key={day} className="flex flex-1 flex-col items-center gap-1 text-xs text-[#534576]">
              <div className="w-full max-w-8 rounded-md bg-[#8864dc]" style={{ height: hours * 9 }} />
              {day}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
