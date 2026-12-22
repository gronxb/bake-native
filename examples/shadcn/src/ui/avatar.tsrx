import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Avatar(props) @{
  <View
    class={cn('group/avatar relative flex flex-row size-8 shrink-0 rounded-full select-none ', props.size === 'lg' ? 'size-10' : props.size === 'sm' ? 'size-6' : '', props.class)}
  >
    {props.children}
  </View>
}

export function AvatarFallback(props) @{
  <View
    class={cn('flex flex-row size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs', props.class)}
  >
    {props.children}
  </View>
}
