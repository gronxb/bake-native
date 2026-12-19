import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Tooltip(props) @{
  @if (props.open) {
    <View
      accessibilityRole="tooltip"
      class={cn('absolute right-0 top-full z-50 bake-fade max-w-xs items-center flex flex-row gap-1.5 rounded-md border-0 bg-foreground px-3 py-1.5 text-xs text-background')}
    >
      {props.children}
    </View>
  }
}
