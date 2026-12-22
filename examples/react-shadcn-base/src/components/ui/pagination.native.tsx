import { Pressable, View } from '@bake-native/react';
import type { ComponentProps } from 'react';
import { cn } from 'cn';
import { buttonVariants } from './button-variants';
import { panel } from '../../controls/parts';

export function Pagination({ children }: ComponentProps<'nav'>) {
  return (
    <View role="navigation" aria-label="pagination" className="flex flex-row justify-center">
      {children}
    </View>
  );
}
export const PaginationContent = panel('flex flex-row gap-1'),
  PaginationItem = panel('flex flex-row');
export function PaginationLink({
  isActive,
  href: _href,
  ...props
}: ComponentProps<'button'> & { isActive?: boolean; href?: string }) {
  return (
    <Pressable
      className={cn(buttonVariants({ variant: isActive ? 'outline' : 'ghost', size: 'icon' }), props.className)}
      aria-pressed={isActive}
      aria-label={props['aria-label']}
      nativeID={props.id}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Pressable>
  );
}
