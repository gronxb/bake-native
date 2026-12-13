import type { ComponentProps } from 'react';
import { Button } from './button';
import { panel } from '../../controls/parts';

export function Pagination({ children }: ComponentProps<'nav'>) {
  return (
    <nav aria-label="pagination" className="flex justify-center">
      {children}
    </nav>
  );
}
export const PaginationContent = panel('flex gap-1'),
  PaginationItem = panel('flex');
export function PaginationLink({
  isActive,
  href: _href,
  ...props
}: ComponentProps<'button'> & { isActive?: boolean; href?: string }) {
  return <Button variant={isActive ? 'outline' : 'ghost'} size="icon" aria-pressed={isActive} {...props} />;
}
