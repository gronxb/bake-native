import { cn } from '../../lib/utils';

export function Card(props) @{
  <div
    data-slot="card"
    class={cn(
      'flex flex-col gap-4 overflow-hidden rounded-xl border border-border bg-card py-5 text-sm text-card-foreground',
      props.class,
    )}
  >
    {props.children}
  </div>
}

export function CardHeader(props) @{
  <div data-slot="card-header" class={cn('flex flex-col gap-1 px-5', props.class)}>
    {props.children}
  </div>
}

export function CardTitle(props) @{
  <div data-slot="card-title" class={cn('text-base font-semibold leading-snug', props.class)}>
    {props.children}
  </div>
}

export function CardDescription(props) @{
  <div data-slot="card-description" class={cn('text-sm text-muted-foreground', props.class)}>
    {props.children}
  </div>
}

export function CardContent(props) @{
  <div data-slot="card-content" class={cn('px-5', props.class)}>
    {props.children}
  </div>
}

export function CardFooter(props) @{
  <div
    data-slot="card-footer"
    class={cn('-mb-5 flex items-center gap-2 border-t border-border bg-muted/40 px-5 py-4', props.class)}
  >
    {props.children}
  </div>
}
