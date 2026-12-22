import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Tabs(props) @{
  <View class={cn('group/tabs flex flex-col gap-2', props.class)}>
    {props.children}
  </View>
}

export function TabsList(props) @{
  <View
    accessibilityRole="tablist"
    class={cn(
      'group/tabs-list flex flex-row w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none bg-muted',
      props.class,
    )}
  >
    {props.children}
  </View>
}

export function TabsTrigger(props) @{
  <Pressable
    accessibilityRole="tab"
    accessibilityState={{ selected: props.active }}
    class={cn(
      "relative flex flex-row h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 dark:hover:text-foreground [&_[viewBox]]:pointer-events-none [&_[viewBox]]:shrink-0 [&_[viewBox]:not([class*='size-'])]:size-4",
      props.active
        ? 'bg-background text-foreground dark:border-input dark:bg-input/30'
        : 'text-foreground/60 dark:text-muted-foreground',
      props.class,
    )}
    onPress={props.onClick}
  >
    {props.children}
  </Pressable>
}

export function TabsContent(props) @{
  <View accessibilityRole="tabpanel" class={cn('flex-1 text-sm outline-none', props.class)}>
    {props.children}
  </View>
}
