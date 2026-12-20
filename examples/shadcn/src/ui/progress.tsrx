import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Progress (radix base) on host elements; class strings and the indicator
// transform verbatim.
export function Progress(props) @{
  <View
    accessibilityRole="progressbar"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={props.value}
    class={cn('relative h-2 w-full overflow-hidden rounded-full bg-primary/20', props.class)}
  >
    <View
      class="h-full w-full flex-1 bg-primary transition-all"
      style={{ transform: `translateX(-${100 - (props.value || 0)}%)` }}
    />
  </View>
}
