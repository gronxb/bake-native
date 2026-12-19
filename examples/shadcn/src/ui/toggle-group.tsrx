import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function ToggleGroup(props) @{
  <View accessibilityRole="group" accessibilityLabel={props['aria-label']} class={cn('group/toggle-group flex flex-row items-center rounded-md', props.class)}>
    {props.children}
  </View>
}

export function ToggleGroupItem(props) @{
  <Pressable
    aria-pressed={props.pressed}
    class={cn(
      'flex flex-row h-8 min-w-0 flex-1 shrink-0 items-center justify-center gap-2 rounded-none border border-l-0 border-input bg-transparent px-2.5 text-sm font-medium whitespace-nowrap outline-none first:rounded-l-md first:border-l last:rounded-r-md hover:bg-muted focus-visible:border-ring data-[state=on]:bg-accent data-[state=on]:text-accent-foreground',
      props.pressed ? 'bg-accent text-accent-foreground' : '',
      props.class,
    )}
    onPress={props.onClick}
  >
    {props.children}
  </Pressable>
}
