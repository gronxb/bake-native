import { View } from '@bake-native/react';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const alertVariants = cva('relative flex flex-col w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm', {
  variants: {
    variant: {
      default: 'bg-card text-card-foreground',
      destructive: 'bg-card text-destructive',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

function Alert({ className, variant, ...props }: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return <View role="alert" className={cn(alertVariants({ variant }), className)} children={props.children} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('font-medium', className)} children={props.children} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('text-sm text-muted-foreground', className)} children={props.children} />;
}

function AlertAction({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('absolute top-2 right-2', className)} children={props.children} />;
}

export { Alert, AlertTitle, AlertDescription, AlertAction };
