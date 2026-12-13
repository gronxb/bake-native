import { ChartContainer } from '../components/ui/chart';
import { BarChart, Bar, XAxis } from 'recharts';
import type { Hours } from './hours';

export function HoursChart({ data }: { data: Hours }) {
  return (
    <ChartContainer config={{ hours: { label: 'Hours', color: 'var(--chart-3)' } }}>
      <BarChart data={data}>
        <XAxis dataKey="day" axisLine={false} tickLine={false} />
        <Bar dataKey="hours" fill="var(--color-hours)" radius={6} />
      </BarChart>
    </ChartContainer>
  );
}
