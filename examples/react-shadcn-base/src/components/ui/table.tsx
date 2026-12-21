import { Text, View, type ViewStyle, type TextStyle } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <View data-slot="table-container" className="relative w-full overflow-x-auto">
      <View
        role="table"
        data-slot="table"
        className={cn('flex w-full flex-col text-sm', className)}
        children={props.children}
        id={props.id}
        style={props.style as ViewStyle}
        aria-label={props['aria-label']}
        onClick={props.onClick}
      />
    </View>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return (
    <View
      role="rowgroup"
      data-slot="table-header"
      className={cn('[&_[role=row]]:border-b', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <View
      role="rowgroup"
      data-slot="table-body"
      className={cn('[&_[role=row]:last-child]:border-0', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <View
      role="rowgroup"
      data-slot="table-footer"
      className={cn('border-t bg-muted/50 font-medium [&>[role=row]]:last:border-b-0', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <View
      role="row"
      data-slot="table-row"
      className={cn(
        'flex flex-row items-center border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted',
        className,
      )}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <View
      role="columnheader"
      data-slot="table-head"
      className={cn(
        'flex h-10 min-w-0 flex-1 flex-col justify-center px-2 text-left font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0',
        className,
      )}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <View
      role="cell"
      data-slot="table-cell"
      className={cn('min-w-0 flex-1 p-2 whitespace-nowrap [&:has([role=checkbox])]:pr-0', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<'caption'>) {
  return (
    <Text
      role="caption"
      data-slot="table-caption"
      className={cn('mt-4 text-sm text-muted-foreground', className)}
      children={props.children}
      id={props.id}
      style={props.style as TextStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
