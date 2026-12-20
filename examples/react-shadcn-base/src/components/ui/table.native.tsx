import { View } from '@bake-native/react';
import type { ComponentProps } from 'react';
import { cn } from 'cn';

// Native hosts use flex rows with explicit column widths and the same table semantics.
type Part = ComponentProps<'div'>;
export function Table({ className, ...props }: Part) {
  return <View role="table" className={cn('flex w-full flex-col text-sm', className)} children={props.children} />;
}
export function TableHeader({ className, ...props }: Part) {
  return <View role="presentation" className={cn('flex flex-col', className)} children={props.children} />;
}
export const TableBody = TableHeader;
export function TableFooter({ className, ...props }: Part) {
  return <TableHeader className={cn('border-t bg-muted font-medium', className)} {...props} />;
}
export function TableRow({ className, ...props }: Part) {
  return <View role="row" className={cn('flex flex-row items-center border-b', className)} children={props.children} />;
}
export function TableHead({ className, ...props }: Part) {
  return (
    <View
      role="columnheader"
      className={cn('flex h-10 min-w-0 flex-1 flex-col justify-center px-2 font-medium', className)}
      children={props.children}
      aria-label={props['aria-label']}
    />
  );
}
export function TableCell({ className, ...props }: Part) {
  return <View role="cell" className={cn('min-w-0 flex-1 p-2', className)} children={props.children} />;
}
export function TableCaption({ className, ...props }: Part) {
  return <View role="text" className={cn('mt-4 text-muted-foreground', className)} children={props.children} />;
}
