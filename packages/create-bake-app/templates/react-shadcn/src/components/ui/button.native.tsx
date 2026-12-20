import { Pressable, type PressableProps } from '@bake-native/react';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';
import { buttonVariants } from './button-variants';

type ButtonProps = Pick<PressableProps, 'children' | 'className' | 'disabled' | 'aria-label' | 'aria-pressed'> & {
  onClick?: () => void;
} & VariantProps<typeof buttonVariants>;

function Button({ className, variant = 'default', size = 'default', onClick, ...props }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onClick}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), 'flex flex-row', className)}
      disabled={props.disabled}
      aria-label={props['aria-label']}
      aria-pressed={props['aria-pressed']}
      children={props.children}
    />
  );
}

export { Button, buttonVariants };
