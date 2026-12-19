import { Text, View } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';
import { ChevronRightIcon, MoreHorizontalIcon } from 'lucide-react';

function Breadcrumb({ className, ...props }: React.ComponentProps<'nav'>) {
  return <View role="navigation" aria-label="breadcrumb" className={cn(className)} children={props.children} />;
}

function BreadcrumbList({ className, ...props }: React.ComponentProps<'ol'>) {
  return (
    <View
      role="list"
      className={cn(
        'flex flex-row flex-wrap items-center gap-1.5 text-sm wrap-break-word text-muted-foreground',
        className,
      )}
      children={props.children}
    />
  );
}

function BreadcrumbItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <View role="listitem" className={cn('flex flex-row items-center gap-1', className)} children={props.children} />
  );
}

function BreadcrumbLink({ className, ...props }: React.ComponentProps<'a'>) {
  return (
    <Text role="link" className={cn('transition-colors hover:text-foreground', className)} children={props.children} />
  );
}

function BreadcrumbPage({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <Text
      role="link"
      aria-disabled="true"
      aria-current="page"
      className={cn('font-normal text-foreground', className)}
      children={props.children}
    />
  );
}

function BreadcrumbSeparator({ children, className, ...props }: React.ComponentProps<'li'>) {
  return (
    <View role="presentation" aria-hidden="true" className={className}>
      {children ?? <ChevronRightIcon size={14} />}
    </View>
  );
}

function BreadcrumbEllipsis({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <View
      role="presentation"
      aria-hidden="true"
      className={cn('flex flex-row size-5 items-center justify-center', className)}
    >
      <MoreHorizontalIcon size={16} />
    </View>
  );
}

export {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbEllipsis,
};
