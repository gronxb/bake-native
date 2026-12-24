import { Text, View } from '@bake-native/react';
import { ChartContainer } from '../components/ui/chart';
import { BarChart, Bar } from 'recharts';
import type { Hours } from './hours';

// The day labels are `Text` on purpose. An `XAxis` draws them as SVG text, which BakeNative refuses.
// The side insets equal the chart's 5px margin, so each label sits under its bar.
export function HoursChart({ data }: { data: Hours }) {
  return (
    <View className="relative">
      <ChartContainer config={{ hours: { label: 'Hours', color: 'var(--chart-3)' } }}>
        <BarChart data={data} margin={{ top: 5, right: 5, bottom: 35, left: 5 }}>
          <Bar dataKey="hours" fill="var(--color-hours)" radius={6} />
        </BarChart>
      </ChartContainer>
      <View className="absolute inset-x-[5px] bottom-3 flex-row">
        {data.map(({ day }) => (
          <Text key={day} className="flex-1 text-center text-xs text-muted-foreground">
            {day}
          </Text>
        ))}
      </View>
    </View>
  );
}
