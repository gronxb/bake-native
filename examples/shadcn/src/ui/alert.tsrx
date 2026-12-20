import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Alert(props) @{
  <View
    accessibilityRole="alert"
    class={cn(
      'relative flex w-full rounded-lg border px-2.5 py-2 text-left text-sm bg-card',
      props.icon ? 'flex-row gap-2' : 'flex-col gap-0.5',
      props.variant === 'destructive' ? 'text-destructive' : 'text-card-foreground',
      props.class,
    )}
  >
    {props.children}
  </View>
}

export function AlertTitle(props) @{
  <View class={cn('font-medium', props.class)}>
    {props.children}
  </View>
}

export function AlertDescription(props) @{
  <View class={cn('text-sm text-muted-foreground', props.class)}>
    {props.children}
  </View>
}
