import { Text, View } from '@bake-native/react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

type CardProps = { className?: string; children?: ReactNode };

function Card({ className, children }: CardProps) {
  return (
    <View
      data-slot="card"
      className={cn(
        'flex flex-col gap-4 overflow-hidden rounded-xl border border-border bg-card py-5 text-sm text-card-foreground',
        className,
      )}
      children={children}
    />
  );
}

function CardHeader({ className, children }: CardProps) {
  return <View data-slot="card-header" className={cn('flex flex-col gap-1 px-5', className)} children={children} />;
}

function CardTitle({ className, children }: CardProps) {
  return (
    <Text
      accessibilityRole="heading"
      aria-level={2}
      data-slot="card-title"
      className={cn('text-base font-semibold leading-snug', className)}
      children={children}
    />
  );
}

function CardDescription({ className, children }: CardProps) {
  return (
    <Text data-slot="card-description" className={cn('text-sm text-muted-foreground', className)} children={children} />
  );
}

function CardContent({ className, children }: CardProps) {
  return <View data-slot="card-content" className={cn('px-5', className)} children={children} />;
}

function CardFooter({ className, children }: CardProps) {
  return (
    <View
      data-slot="card-footer"
      className={cn('-mb-5 flex flex-row items-center gap-2 border-t border-border bg-muted/40 px-5 py-4', className)}
      children={children}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
