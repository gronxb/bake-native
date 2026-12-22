import { Pressable, type PressableProps } from '@bake-native/react';
import type { VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { buttonVariants } from './button-variants';

export { buttonVariants };
type Props = Omit<PressableProps, 'onClick'> &
  VariantProps<typeof buttonVariants> & {
    onClick?: () => void;
    type?: 'button' | 'submit' | 'reset';
  };
export function Button({ className, variant, size, type: _type, onClick, ...props }: Props) {
  return (
    <Pressable
      className={cn(buttonVariants({ variant, size }), className)}
      onPress={onClick}
      children={props.children}
      disabled={props.disabled}
      role={props.role}
      aria-label={props['aria-label']}
      aria-pressed={props['aria-pressed']}
      aria-checked={props['aria-checked']}
      aria-current={props['aria-current']}
    />
  );
}
