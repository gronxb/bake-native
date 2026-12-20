import { View } from '@bake-native/react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

function Empty({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl p-6 text-center',
        className,
      )}
      children={props.children}
    />
  );
}

function EmptyHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex max-w-sm flex-col items-center gap-2', className)} children={props.children} />;
}

const emptyMediaVariants = cva('mb-2 flex flex-row shrink-0 items-center justify-center', {
  variants: {
    variant: {
      default: 'bg-transparent',
      icon: 'flex flex-row size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

function EmptyMedia({
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof emptyMediaVariants>) {
  return <View className={cn(emptyMediaVariants({ variant, className }))} children={props.children} />;
}

function EmptyTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View className={cn('font-heading text-sm font-medium tracking-tight', className)} children={props.children} />
  );
}

function EmptyDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return <View className={cn('text-sm/relaxed text-muted-foreground', className)} children={props.children} />;
}

function EmptyContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm', className)}
      children={props.children}
    />
  );
}

export { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent, EmptyMedia };
