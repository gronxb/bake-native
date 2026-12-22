import { View } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

function Card({ className, size = 'default', ...props }: React.ComponentProps<'div'> & { size?: 'default' | 'sm' }) {
  return (
    <View
      data-slot="card"
      data-size={size}
      className={cn(
        'group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10',
        size === 'sm' ? '[--card-spacing:--spacing(3)]' : '[--card-spacing:--spacing(4)]',
        className,
      )}
      children={props.children}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      data-slot="card-header"
      className={cn(
        'group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)',
        className,
      )}
      children={props.children}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      data-slot="card-title"
      className={cn('font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm', className)}
      children={props.children}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      data-slot="card-description"
      className={cn('text-sm text-muted-foreground', className)}
      children={props.children}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      data-slot="card-action"
      className={cn('col-start-2 row-span-2 row-start-1 self-start justify-self-end', className)}
      children={props.children}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <View data-slot="card-content" className={cn('px-(--card-spacing)', className)} children={props.children} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      data-slot="card-footer"
      className={cn('flex flex-row items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)', className)}
      children={props.children}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent };
