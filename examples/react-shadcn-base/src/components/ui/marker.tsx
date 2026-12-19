import * as React from 'react';
import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const markerVariants = cva('relative flex min-h-4 w-full items-center gap-2 text-left text-sm text-muted-foreground', {
  variants: {
    variant: {
      default: '',
      separator: 'justify-center',
      border: 'border-b border-border pb-2',
    },
  },
});

function Marker({
  className,
  variant = 'default',
  render,
  ...props
}: useRender.ComponentProps<'div'> & VariantProps<typeof markerVariants>) {
  const line = <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-border" />;
  return useRender({
    defaultTagName: 'div',
    props: mergeProps<'div'>(
      {
        className: cn(markerVariants({ variant, className })),
      },
      variant === 'separator'
        ? {
            ...props,
            children: (
              <>
                {line}
                {props.children}
                {line}
              </>
            ),
          }
        : props,
    ),
    render,
    state: {
      slot: 'marker',
      variant,
    },
  });
}

function MarkerIcon({ className, ...props }: React.ComponentProps<'span'>) {
  return <span data-slot="marker-icon" aria-hidden="true" className={cn('size-4 shrink-0', className)} {...props} />;
}

function MarkerContent({ className, ...props }: React.ComponentProps<'span'>) {
  return <span data-slot="marker-content" className={cn('min-w-0 wrap-break-word', className)} {...props} />;
}

export { Marker, MarkerIcon, MarkerContent, markerVariants };
