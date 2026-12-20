import { Text, View } from '@bake-native/react';
import { Layers, LayoutDashboard, Clock3, CircleCheck } from 'lucide-react';
import { Button } from '../components/ui/button';
import { filters, type Filter } from './projects';

export function Brand() {
  return (
    <View className="flex flex-row min-w-0 items-center gap-2">
      <View className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
        <Layers size={19} />
      </View>
      <Text className="truncate text-lg font-semibold tracking-tight">__TITLE__</Text>
    </View>
  );
}
export function Navigation({ filter, select }: { filter: Filter; select: (value: Filter) => void }) {
  return (
    <View
      accessibilityRole="navigation"
      accessibilityLabel="Project filters"
      className="flex flex-row gap-1 rounded-xl bg-muted p-1 lg:flex-col lg:bg-transparent lg:p-0"
    >
      {filters.map((name, i) => (
        <Button
          key={name}
          aria-pressed={filter === name}
          className="flex-1 gap-1 px-1 text-xs sm:gap-2 sm:px-2 sm:text-sm lg:flex-none lg:justify-start lg:px-3"
          variant={filter === name ? 'default' : 'ghost'}
          onClick={() => select(name)}
        >
          {i === 0 ? <LayoutDashboard size={16} /> : i === 1 ? <Clock3 size={16} /> : <CircleCheck size={16} />}
          {name}
        </Button>
      ))}
    </View>
  );
}
