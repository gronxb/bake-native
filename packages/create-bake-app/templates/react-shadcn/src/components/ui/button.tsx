import { Button as ButtonPrimitive } from '@base-ui/react/button';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import { buttonVariants } from './button-variants';

function Button({
  className,
  variant = 'default',
  size = 'default',
  type = 'button',
  ...props
}: Omit<ButtonPrimitive.Props, 'className'> & { className?: string } & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
