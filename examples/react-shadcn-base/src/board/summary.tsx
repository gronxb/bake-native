import { Pressable, Text, View } from '@bake-native/react';
import { ArrowUpRight } from 'lucide-react';
import { Card } from '../components/ui/card';
import { weeks } from '../collection/hours';
import { Mark } from './art';
import { projects } from './projects';

export function Summary({ shipped, report, wide }: { wide: boolean; shipped: number; report: () => void }) {
  return (
    <View className={wide ? 'flex flex-row gap-5' : 'flex flex-col'}>
      <Card
        className={
          wide
            ? 'flex-1 justify-between gap-5 bg-[#104f49] p-7 text-white ring-0'
            : 'gap-5 bg-[#104f49] p-5 text-white ring-0'
        }
      >
        <View className="flex flex-row items-center justify-between gap-2">
          <View>
            <Text className="mb-1 text-xs font-semibold tracking-widest text-[#b3efb5]">SPRINT 08</Text>
            <Text role="heading" className="text-3xl font-semibold tracking-tight lg:text-4xl">
              Launch week
            </Text>
            <Text role="status" className="mt-2 text-sm text-[#dcf8ed]">
              {shipped} of {projects.length} shipped
            </Text>
          </View>
          <Mark wide={wide} />
        </View>
        <View aria-hidden="true" className="flex flex-row gap-1.5">
          {projects.map(({ name }, i) => (
            <View key={name} className={`h-2 flex-1 rounded-full ${i < shipped ? 'bg-[#b3efb5]' : 'bg-[#39726b]'}`} />
          ))}
        </View>
      </Card>
      {wide && (
        <View className="flex flex-row w-2/5">
          <HoursSummary report={report} />
        </View>
      )}
    </View>
  );
}
export function HoursSummary({ report }: { report: () => void }) {
  const hours = weeks[0];
  const total = hours.reduce((sum, d) => sum + d.hours, 0);
  return (
    <Card className="w-full justify-between gap-3 bg-[#eae4ff] p-6 ring-0">
      <Pressable
        aria-label="View studio hours"
        onPress={report}
        className="flex flex-row items-center justify-between text-left text-sm font-medium text-[#493675]"
      >
        Studio hours <ArrowUpRight size={18} />
      </Pressable>
      <View className="flex flex-row items-end justify-between gap-3">
        <View className="flex flex-col gap-1 text-[#3b2962]">
          <Text className="text-4xl font-semibold tracking-tight">{total}h</Text>
          <Text className="text-xs">of 40 hours</Text>
        </View>
        <View
          className="flex flex-row flex-1 items-end justify-end gap-2"
          role="img"
          aria-label={hours.map((row) => row.day + ' ' + row.hours + 'h').join(', ')}
        >
          {hours.map(({ day, hours }) => (
            <View key={day} className="flex flex-1 flex-col items-center gap-1 text-xs text-[#534576]">
              <View className="w-full max-w-8 rounded-md bg-[#8864dc]" style={{ height: hours * 9 }} />
              {day}
            </View>
          ))}
        </View>
      </View>
    </Card>
  );
}
