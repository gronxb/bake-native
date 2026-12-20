import { Text, View } from '@bake-native/react';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { Separator } from '@/components/ui/separator';

function ItemGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <View role="list" className={cn('flex w-full flex-col gap-4', className)} children={props.children} />;
}

function ItemSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
  return <Separator data-slot="item-separator" orientation="horizontal" className={cn('my-2', className)} {...props} />;
}

const itemVariants = cva(
  'flex flex-row w-full flex-wrap items-center rounded-lg border text-sm transition-colors duration-100 outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50',
  {
    variants: {
      variant: {
        default: 'border-transparent',
        outline: 'border-border',
        muted: 'border-transparent bg-muted/50',
      },
      size: {
        default: 'gap-2.5 px-3 py-2.5',
        sm: 'gap-2.5 px-3 py-2.5',
        xs: 'gap-2 px-2.5 py-2',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Item({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof itemVariants>) {
  return <View className={cn(itemVariants({ variant, size, className }))} children={props.children} />;
}

const itemMediaVariants = cva('flex flex-row shrink-0 items-center justify-center gap-2', {
  variants: {
    variant: {
      default: 'bg-transparent',
      icon: 'size-4',
      image: 'size-10 overflow-hidden rounded-sm [&_img]:size-full [&_img]:object-cover',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

function ItemMedia({
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof itemMediaVariants>) {
  return <View className={cn(itemMediaVariants({ variant, className }))} children={props.children} />;
}

function ItemContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex flex-1 flex-col gap-1', className)} children={props.children} />;
}

function ItemTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'line-clamp-1 flex flex-row w-fit items-center gap-2 text-sm leading-snug font-medium underline-offset-4',
        className,
      )}
      children={props.children}
    />
  );
}

function ItemDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <Text
      className={cn('line-clamp-2 text-left text-sm leading-normal font-normal text-muted-foreground', className)}
      children={props.children}
    />
  );
}

function ItemActions({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex flex-row items-center gap-2', className)} children={props.children} />;
}

function ItemHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex flex-row basis-full items-center justify-between gap-2', className)}
      children={props.children}
    />
  );
}

function ItemFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex flex-row basis-full items-center justify-between gap-2', className)}
      children={props.children}
    />
  );
}

export {
  Item,
  ItemMedia,
  ItemContent,
  ItemActions,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
  ItemDescription,
  ItemHeader,
  ItemFooter,
};
