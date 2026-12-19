import type { ComponentProps } from 'react';
import { cn } from 'cn';

// Native hosts use flex rows with explicit column widths and the same table semantics.
type Part = ComponentProps<'div'>;
export function Table({ className, ...props }: Part) {
  return <div role="table" className={cn('flex w-full flex-col text-sm', className)} {...props} />;
}
export function TableHeader({ className, ...props }: Part) {
  return <div role="presentation" className={cn('flex flex-col', className)} {...props} />;
}
export const TableBody = TableHeader;
export function TableFooter({ className, ...props }: Part) {
  return <TableHeader className={cn('border-t bg-muted font-medium', className)} {...props} />;
}
export function TableRow({ className, ...props }: Part) {
  return <div role="row" className={cn('flex flex-row items-center border-b', className)} {...props} />;
}
export function TableHead({ className, ...props }: Part) {
  return (
    <div
      role="columnheader"
      className={cn('flex h-10 min-w-0 flex-1 flex-col justify-center px-2 font-medium', className)}
      {...props}
    />
  );
}
export function TableCell({ className, ...props }: Part) {
  return <div role="cell" className={cn('min-w-0 flex-1 p-2', className)} {...props} />;
}
export function TableCaption({ className, ...props }: Part) {
  return <div role="text" className={cn('mt-4 text-muted-foreground', className)} {...props} />;
}
