import { Pressable, Text, View, type ViewStyle, type TextStyle } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

import { Button, buttonVariants } from '@/components/ui/button';
import { ChevronLeftIcon, ChevronRightIcon, MoreHorizontalIcon } from 'lucide-react';

function Pagination({ className, ...props }: React.ComponentProps<'nav'>) {
  return (
    <View
      role="navigation"
      aria-label={props['aria-label'] ?? 'pagination'}
      data-slot="pagination"
      className={cn('mx-auto flex flex-row w-full justify-center', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      onClick={props.onClick}
    />
  );
}

function PaginationContent({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <View
      role="list"
      data-slot="pagination-content"
      className={cn('flex flex-row items-center gap-0.5', className)}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

function PaginationItem({ ...props }: React.ComponentProps<'li'>) {
  return (
    <View
      role="listitem"
      data-slot="pagination-item"
      className={props.className}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    />
  );
}

type PaginationLinkProps = {
  isActive?: boolean;
} & Pick<React.ComponentProps<typeof Button>, 'size'> &
  React.ComponentProps<'a'>;

function PaginationLink({ className, isActive, size = 'icon', href, onClick, ...props }: PaginationLinkProps) {
  return (
    <Pressable
      role={props.role ?? 'button'}
      tabIndex={props.tabIndex}
      aria-disabled={props['aria-disabled']}
      aria-current={isActive ? 'page' : undefined}
      data-slot="pagination-link"
      data-active={isActive}
      className={cn(buttonVariants({ variant: isActive ? 'outline' : 'ghost', size, className }))}
      onClick={(event) => {
        onClick?.(event as React.MouseEvent<HTMLAnchorElement>);
        if (href && !event.defaultPrevented) {
          if (props.target && props.target !== '_self') window.open(href, props.target, 'noopener');
          else window.location.assign(href);
        }
      }}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
      onKeyDown={props.onKeyDown && ((e) => props.onKeyDown?.(e as React.KeyboardEvent<HTMLAnchorElement>))}
    />
  );
}

function PaginationPrevious({
  className,
  text = 'Previous',
  ...props
}: React.ComponentProps<typeof PaginationLink> & { text?: string }) {
  return (
    <PaginationLink aria-label="Go to previous page" size="default" className={cn('pl-1.5!', className)} {...props}>
      <ChevronLeftIcon data-icon="inline-start" />
      <Text className="hidden sm:block">{text}</Text>
    </PaginationLink>
  );
}

function PaginationNext({
  className,
  text = 'Next',
  ...props
}: React.ComponentProps<typeof PaginationLink> & { text?: string }) {
  return (
    <PaginationLink aria-label="Go to next page" size="default" className={cn('pr-1.5!', className)} {...props}>
      <Text className="hidden sm:block">{text}</Text>
      <ChevronRightIcon data-icon="inline-end" />
    </PaginationLink>
  );
}

function PaginationEllipsis({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <Text
      aria-hidden
      data-slot="pagination-ellipsis"
      className={cn("flex size-8 items-center justify-center [&_svg:not([class*='size-'])]:size-4", className)}
      id={props.id}
      style={props.style as TextStyle}
      aria-label={props['aria-label']}
      onClick={props.onClick}
    >
      <MoreHorizontalIcon />
      <Text className="sr-only">More pages</Text>
    </Text>
  );
}

export {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
};
