import { View } from '@bake-native/react';
import type { ComponentProps } from 'react';
import { Button } from './button';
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
  return <Button variant={isActive ? 'outline' : 'ghost'} size="icon" aria-pressed={isActive} {...props} />;
}
