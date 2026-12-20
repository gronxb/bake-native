import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Separator(props) @{
  <View
    accessibilityRole="separator"
    class={cn(
      'shrink-0 bg-border', props.orientation === 'vertical' ? 'h-full w-px' : 'h-px w-full',
      props.class,
    )}
  />
}
