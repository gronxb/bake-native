import type { ComponentProps } from 'react';
import { Button, buttonVariants } from '../components/ui/button';
import { cn } from 'cn';

type Props = Pick<ComponentProps<'button'>, 'onClick' | 'children' | 'aria-pressed' | 'className'> &
  Pick<ComponentProps<typeof Button>, 'variant' | 'size'>;

// Base UI's useButton checks HTMLElement in Floating UI. Native hosts handle presses themselves.
export function Action({ variant, size, className, ...props }: Props) {
  if (import.meta.env.BAKE_TARGET === 'web')
    return <Button variant={variant} size={size} className={className} {...props} />;
  return (
    <button type="button" data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />
  );
}
