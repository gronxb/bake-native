import { Text, View } from '@bake-native/react';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const markerVariants = cva(
  'relative flex flex-row min-h-4 w-full items-center gap-2 text-left text-sm text-muted-foreground',
  {
    variants: {
      variant: {
        default: '',
        separator: 'justify-center',
        border: 'border-b border-border pb-2',
      },
    },
  },
);

function Marker({
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof markerVariants>) {
  const line = <View aria-hidden="true" className="h-px min-w-0 flex-1 bg-border" />;
  return (
    <View className={cn(markerVariants({ variant, className }))}>
      {variant === 'separator' && line}
      {props.children}
      {variant === 'separator' && line}
    </View>
  );
}

function MarkerIcon({ className, ...props }: React.ComponentProps<'span'>) {
  return <View aria-hidden="true" className={cn('size-4 shrink-0', className)} children={props.children} />;
}

function MarkerContent({ className, ...props }: React.ComponentProps<'span'>) {
  return <Text className={cn('min-w-0 wrap-break-word', className)} children={props.children} />;
}

export { Marker, MarkerIcon, MarkerContent, markerVariants };
