import { View } from '@bake-native/react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { Separator } from '@/components/ui/separator';

const buttonGroupVariants = cva('flex w-fit items-stretch gap-1', {
  variants: {
    orientation: {
      horizontal: 'flex-row',
      vertical: 'flex-col',
    },
  },
  defaultVariants: {
    orientation: 'horizontal',
  },
});

function ButtonGroup({
  className,
  orientation,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof buttonGroupVariants>) {
  return (
    <View
      role="group"
      className={cn(buttonGroupVariants({ orientation }), className)}
      children={props.children}
      aria-label={props['aria-label']}
    />
  );
}

function ButtonGroupText({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'flex flex-row items-center gap-2 rounded-lg border bg-muted px-2.5 text-sm font-medium',
        className,
      )}
      children={props.children}
    />
  );
}

function ButtonGroupSeparator({
  className,
  orientation = 'vertical',
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="button-group-separator"
      orientation={orientation}
      className={cn(
        'relative self-stretch bg-input',
        orientation === 'vertical' ? 'my-px h-auto' : 'mx-px w-auto',
        className,
      )}
      {...props}
    />
  );
}

export { ButtonGroup, ButtonGroupSeparator, ButtonGroupText, buttonGroupVariants };
