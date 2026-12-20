import { Text, View } from '@bake-native/react';
import { Card } from '../components/ui/card';
import { days } from './projects';

export function Activity({ hours, total, shipped }: { hours: number[]; total: number; shipped: number }) {
  const max = Math.max(1, ...hours);
  return (
    <View className="flex flex-col gap-4 sm:flex-row">
      <Card className="flex-1 justify-between gap-4 rounded-2xl border-0 bg-primary p-5 text-primary-foreground lg:p-7">
        <Text className="font-medium">Projects shipped</Text>
        <Text className="text-4xl font-semibold tracking-tight">
          {shipped} <Text className="text-lg opacity-80">of {total}</Text>
        </Text>
        <View className="flex flex-row gap-1.5">
          {Array.from({ length: total }, (_, i) => (
            <View
              key={i}
              className={
                i < shipped
                  ? 'h-2 flex-1 rounded-full bg-primary-foreground'
                  : 'h-2 flex-1 rounded-full bg-primary-foreground/25'
              }
            />
          ))}
        </View>
      </Card>
      <Card className="flex-1 gap-3 rounded-2xl p-5 lg:px-7">
        <View className="flex flex-row items-center justify-between">
          <Text className="font-medium">Weekly activity</Text>
          <Text className="font-semibold">{hours.reduce((n, h) => n + h, 0)} hours</Text>
        </View>
        <View className="flex flex-row items-end gap-3">
          {hours.map((h, i) => (
            <View key={days[i]} className="flex flex-1 flex-col items-center gap-1">
              <Text className="text-xs font-medium">{h}</Text>
              <View
                style={{ height: Math.max(3, Math.round((50 * h) / max)) }}
                className={'w-full rounded-md ' + (h === max ? 'bg-primary' : 'bg-[#baa6fa]')}
              />
              <Text className="text-xs text-muted-foreground">{days[i]}</Text>
            </View>
          ))}
        </View>
      </Card>
    </View>
  );
}
