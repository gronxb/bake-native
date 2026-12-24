import { Text, View } from '@bake-native/react';
import type { Hours } from './hours';

export function HoursChart({ data }: { data: Hours }) {
  const max = Math.max(1, ...data.map((row) => row.hours));
  return (
    <View
      role="img"
      aria-label={data.map((row) => row.day + ' ' + row.hours).join(', ')}
      className="flex flex-row h-40 gap-3"
    >
      {data.map((row) => (
        <View key={row.day} className="flex flex-1 flex-col justify-end gap-1 text-center text-xs">
          <View className="rounded-t-md bg-chart-3" style={{ height: (row.hours / max) * 128 }} />
          <Text style={{ fontSize: 14 }}>{row.day}</Text>
        </View>
      ))}
    </View>
  );
}
