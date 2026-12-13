import type { Hours } from './hours';

export function HoursChart({ data }: { data: Hours }) {
  const max = Math.max(1, ...data.map((row) => row.hours));
  return (
    <div
      data-slot="chart"
      role="img"
      aria-label={data.map((row) => row.day + ' ' + row.hours).join(', ')}
      className="flex h-40 gap-3"
    >
      {data.map((row) => (
        <div key={row.day} className="flex flex-1 flex-col justify-end gap-1 text-center text-xs">
          <div className="rounded-t-md bg-chart-3" style={{ height: (row.hours / max) * 128 }} />
          <span>{row.day}</span>
        </div>
      ))}
    </div>
  );
}
