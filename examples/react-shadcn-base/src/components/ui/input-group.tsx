'use client';

import { Text, View, type ViewStyle, type TextStyle } from '@bake-native/react';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { Button } from './button';
import { Input } from './input';
import { Textarea } from './textarea';

function InputGroup({ className, ...props }: React.ComponentProps<'div'>) {
  const parts = React.Children.toArray(props.children);
  const stacked = parts.some(
    (part) =>
      React.isValidElement<{ align?: string }>(part) &&
      part.type === InputGroupAddon &&
      part.props.align?.startsWith('block-'),
  );
  const multiline = parts.some((part) => React.isValidElement(part) && part.type === InputGroupTextarea);
  return (
    <View
      data-slot="input-group"
      role="group"
      className={cn(
        'relative flex w-full min-w-0 items-center rounded-lg border border-input transition-colors outline-none',
        stacked ? 'flex-col' : 'flex-row',
        !stacked && !multiline && 'h-10',
        className,
      )}
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
    />
  );
}

const inputGroupAddonVariants = cva(
  'flex flex-row h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none',
  {
    variants: {
      align: {
        'inline-start': 'order-first pl-2',
        'inline-end': 'order-last pr-2',
        'block-start': 'order-first w-full justify-start px-2.5 pt-2',
        'block-end': 'order-last w-full justify-start px-2.5 pb-2',
      },
    },
    defaultVariants: {
      align: 'inline-start',
    },
  },
);

function InputGroupAddon({
  className,
  align = 'inline-start',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <View
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={
        props.onClick ??
        ((e) => {
          if (import.meta.env.BAKE_TARGET !== 'web') return;
          if ((e.target as HTMLElement).closest('button')) {
            return;
          }
          e.currentTarget.parentElement?.querySelector('input')?.focus();
        })
      }
      children={props.children}
      id={props.id}
      style={props.style as ViewStyle}
      aria-label={props['aria-label']}
    />
  );
}

const inputGroupButtonVariants = cva('flex flex-row items-center gap-2 text-sm shadow-none', {
  variants: {
    size: {
      xs: 'h-6 gap-1 rounded-[calc(var(--radius)-3px)] px-1.5',
      sm: '',
      'icon-xs': 'size-6 rounded-[calc(var(--radius)-3px)] p-0',
      'icon-sm': 'size-8 p-0',
    },
  },
  defaultVariants: {
    size: 'xs',
  },
});

function InputGroupButton({
  className,
  type = 'button',
  variant = 'ghost',
  size = 'xs',
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'size' | 'type'> &
  VariantProps<typeof inputGroupButtonVariants> & {
    type?: 'button' | 'submit' | 'reset';
  }) {
  return (
    <Button
      type={type}
      data-size={size}
      variant={variant}
      className={cn(inputGroupButtonVariants({ size }), className)}
      {...props}
    />
  );
}

function InputGroupText({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <Text
      className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}
      children={props.children}
      id={props.id}
      style={props.style as TextStyle}
      aria-label={props['aria-label']}
    />
  );
}

function InputGroupInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        'flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus:ring-0 disabled:bg-transparent',
        className,
      )}
      {...props}
    />
  );
}

function InputGroupTextarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        'flex-1 resize-none rounded-none border-0 bg-transparent py-2 shadow-none ring-0 focus:ring-0 disabled:bg-transparent',
        className,
      )}
      {...props}
    />
  );
}

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupInput, InputGroupTextarea };
