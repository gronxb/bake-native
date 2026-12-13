import { Button as Primitive } from '@base-ui/react/button';
import type { ComponentProps } from 'react';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import { buttonVariants } from './button-variants';
function Button({
  className,
  variant = 'default',
  size = 'default',
  type = 'button',
  ...props
}: Omit<ComponentProps<typeof Primitive>, 'className'> & { className?: string } & VariantProps<typeof buttonVariants>) {
  return (
    <Primitive
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
