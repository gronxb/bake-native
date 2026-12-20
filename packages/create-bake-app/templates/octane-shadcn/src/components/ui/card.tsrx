import { Text, View } from '@bake-native/octane';
import { cn } from '../../lib/utils';

export function Card(props) @{
  <View
    data-slot="card"
    class={cn(
      'flex flex-col gap-4 overflow-hidden rounded-xl border border-border bg-card py-5 text-sm text-card-foreground',
      props.class,
    )}
  >
    {props.children}
  </View>
}

export function CardHeader(props) @{
  <View data-slot="card-header" class={cn('flex flex-col gap-1 px-5', props.class)}>
    {props.children}
  </View>
}

export function CardTitle(props) @{
  <Text accessibilityRole="heading" aria-level={2} data-slot="card-title" class={cn('text-base font-semibold leading-snug', props.class)}>
    {props.children}
  </Text>
}

export function CardDescription(props) @{
  <Text data-slot="card-description" class={cn('text-sm text-muted-foreground', props.class)}>
    {props.children}
  </Text>
}

export function CardContent(props) @{
  <View data-slot="card-content" class={cn('px-5', props.class)}>
    {props.children}
  </View>
}

export function CardFooter(props) @{
  <View
    data-slot="card-footer"
    class={cn('-mb-5 flex flex-row items-center gap-2 border-t border-border bg-muted/40 px-5 py-4', props.class)}
  >
    {props.children}
  </View>
}
