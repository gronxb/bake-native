import { Text, View } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../collection/kit';
import { ChevronRightIcon } from 'lucide-react';

function Trace({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex w-full min-w-0 flex-col gap-2', className)} children={props.children} />;
}

function TraceLine({
  className,
  status,
  ...props
}: React.ComponentProps<'span'> & {
  status?: 'running' | 'error' | 'pending';
}) {
  return (
    <View
      className={cn(
        'flex flex-row w-fit max-w-full min-w-0 items-center gap-2 text-sm text-muted-foreground transition-colors',
        status === 'error' && 'text-destructive',
        status === 'pending' && 'opacity-60',
        className,
      )}
      children={props.children}
    />
  );
}

function TraceIcon({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <View
      aria-hidden="true"
      className={cn('flex flex-row size-4 shrink-0 items-center justify-center [&_svg]:size-4', className)}
      children={props.children}
    />
  );
}

function TraceTitle({ className, ...props }: React.ComponentProps<'span'>) {
  return <Text className={cn('min-w-0 truncate', className)} children={props.children} />;
}

function TraceDescription({ className, ...props }: React.ComponentProps<'span'>) {
  return <Text className={cn('shrink-0 text-muted-foreground/70 tabular-nums', className)} children={props.children} />;
}

function TraceCollapsible({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Collapsible>, 'open'> &
  (
    | { open?: undefined }
    | {
        open: boolean;
        onOpenChange: NonNullable<React.ComponentProps<typeof Collapsible>['onOpenChange']>;
      }
  )) {
  return (
    <Collapsible data-slot="trace-collapsible" className={cn('flex w-full min-w-0 flex-col', className)} {...props} />
  );
}

function TraceCollapsibleTrigger({ className, children, ...props }: React.ComponentProps<typeof CollapsibleTrigger>) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      className={cn(
        'flex flex-row w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus:ring-3 focus:ring-ring/50',
        className,
      )}
      {...props}
    >
      {children}
      <TraceIcon className="transition-transform">
        <ChevronRightIcon />
      </TraceIcon>
    </CollapsibleTrigger>
  );
}

function TraceCollapsibleContent({ className, children, ...props }: React.ComponentProps<typeof CollapsibleContent>) {
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      className="h-(--collapsible-panel-height) min-w-0 overflow-hidden transition-[height] duration-200"
      {...props}
    >
      <View
        className={cn(
          'mt-2 mb-1 ml-[calc(--spacing(2)-1px)] min-w-0 border-l pr-1 pl-4 leading-relaxed wrap-break-word text-muted-foreground',
          className,
        )}
      >
        {children}
      </View>
    </CollapsibleContent>
  );
}

export {
  Trace,
  TraceLine,
  TraceIcon,
  TraceTitle,
  TraceDescription,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
};
