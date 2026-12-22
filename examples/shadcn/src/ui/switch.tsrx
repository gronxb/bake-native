import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Switch(props) @{
  <Pressable
    accessibilityRole="switch"
    accessibilityState={{ checked: props.checked, disabled: props.disabled }}
    accessibilityLabel={props['aria-label']}
    class={cn(
      'flex flex-row shrink-0 items-center rounded-full border border-transparent transition-all',
      props.size === 'sm' ? 'h-3.5 w-6' : 'h-[1.15rem] w-8',
      props.checked ? 'bg-primary' : 'bg-input dark:bg-input/80',
      props.class,
    )}
    onPress={() => props.onCheckedChange?.(!props.checked)}
  >
    <View
      class={cn('rounded-full bg-background transition-transform', props.size === 'sm' ? 'size-3' : 'size-4', props.checked ? 'translate-x-[calc(100%-2px)] dark:bg-primary-foreground' : 'translate-x-0 dark:bg-foreground')}
    />
  </Pressable>
}
