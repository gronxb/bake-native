import { View } from '@bake-native/react';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';

const attachmentVariants = cva(
  'relative flex w-fit max-w-full min-w-0 shrink-0 flex-wrap rounded-xl border bg-card text-card-foreground transition-colors',
  {
    variants: {
      size: {
        default: 'gap-2 px-2.5 py-2 text-sm',
        sm: 'gap-2.5 px-2 py-1.5 text-xs',
        xs: 'gap-1.5 rounded-lg px-1.5 py-1 text-xs',
      },
      orientation: {
        horizontal: 'min-w-40 flex-row items-center',
        vertical: 'w-30 flex-col',
      },
    },
  },
);

function Attachment({
  className,
  state = 'done',
  size = 'default',
  orientation = 'horizontal',
  ...props
}: React.ComponentProps<'div'> &
  VariantProps<typeof attachmentVariants> & {
    state?: 'idle' | 'uploading' | 'processing' | 'error' | 'done';
  }) {
  return (
    <View
      className={cn(attachmentVariants({ size, orientation }), state === 'error' && 'border-destructive/30', className)}
      children={props.children}
    />
  );
}

function AttachmentMedia({
  className,
  variant = 'icon',
  ...props
}: React.ComponentProps<'div'> & { variant?: 'icon' | 'image' }) {
  return (
    <View
      className={cn(
        'relative flex flex-row aspect-square w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-foreground',
        variant === 'image' && '[&_img]:size-full [&_img]:object-cover',
        className,
      )}
      children={props.children}
    />
  );
}

function AttachmentContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex max-w-full min-w-0 flex-1 flex-col leading-tight', className)}
      children={props.children}
    />
  );
}

function AttachmentTitle({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <View
      className={cn('flex flex-col max-w-full min-w-0 truncate font-medium', className)}
      children={props.children}
    />
  );
}

function AttachmentDescription({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <View
      className={cn('mt-0.5 flex flex-col min-w-0 truncate text-xs text-muted-foreground', 'max-w-full', className)}
      children={props.children}
    />
  );
}

function AttachmentActions({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View className={cn('relative z-20 flex flex-row shrink-0 items-center', className)} children={props.children} />
  );
}

function AttachmentAction({ className, variant, size = 'icon-xs', ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="attachment-action"
      variant={variant ?? 'ghost'}
      size={size}
      className={cn(className)}
      {...props}
    />
  );
}

function AttachmentTrigger({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" className={cn('absolute inset-0 z-10 outline-none', className)} {...props} />;
}

function AttachmentGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View className={cn('flex flex-row min-w-0 gap-3 overflow-x-auto py-1', className)} children={props.children} />
  );
}

export {
  Attachment,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
  AttachmentActions,
  AttachmentAction,
  AttachmentTrigger,
};
