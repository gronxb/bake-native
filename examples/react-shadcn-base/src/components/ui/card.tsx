import { View } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

function Card({ className, size = 'default', ...props }: React.ComponentProps<'div'> & { size?: 'default' | 'sm' }) {
  return (
    <View
      className={cn(
        'flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10',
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
      className={cn('flex flex-col items-start gap-1 rounded-t-xl px-(--card-spacing)', className)}
      children={props.children}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View className={cn('font-heading text-base leading-snug font-medium', className)} children={props.children} />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('text-sm text-muted-foreground', className)} children={props.children} />;
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('self-end', className)} children={props.children} />;
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('px-(--card-spacing)', className)} children={props.children} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex flex-row items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)', className)}
      children={props.children}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent };
