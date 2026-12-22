import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Alert(props) @{
  <View
    data-slot="alert"
    accessibilityRole="alert"
    class={cn(
      "group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm [&>[viewBox]]:row-span-2 [&>[viewBox]]:translate-y-0.5 [&>[viewBox]]:text-current [&>[viewBox]:not([class*='size-'])]:size-4",
      props.icon ? 'grid-cols-[auto_1fr] gap-x-2' : '',
      props.variant === 'destructive' ? 'bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 [&>[viewBox]]:text-current' : 'bg-card text-card-foreground',
      props.class,
    )}
  >
    {props.children}
  </View>
}

export function AlertTitle(props) @{
  <View data-slot="alert-title" class={cn('font-medium', props.icon ? 'col-start-2' : '', props.class)}>
    {props.children}
  </View>
}

export function AlertDescription(props) @{
  <View data-slot="alert-description" class={cn('text-sm text-muted-foreground', props.icon ? 'col-start-2' : '', props.class)}>
    {props.children}
  </View>
}
