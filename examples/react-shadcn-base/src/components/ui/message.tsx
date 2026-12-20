import { View } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

function MessageGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex min-w-0 flex-col gap-2', className)} children={props.children} />;
}

function Message({ className, align = 'start', ...props }: React.ComponentProps<'div'> & { align?: 'start' | 'end' }) {
  return (
    <View
      data-align={align}
      className={cn(
        'relative flex w-full min-w-0 gap-2 text-sm',
        align === 'end' ? 'flex-row-reverse' : 'flex-row',
        className,
      )}
      children={props.children}
    />
  );
}

function MessageAvatar({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'flex flex-row w-fit min-w-8 shrink-0 items-center justify-center self-end overflow-hidden rounded-full bg-muted',
        className,
      )}
      children={props.children}
    />
  );
}

function MessageContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View className={cn('flex w-full min-w-0 flex-col gap-2.5 wrap-break-word', className)} children={props.children} />
  );
}

function MessageHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'flex flex-row max-w-full min-w-0 items-center px-3 text-xs font-medium text-muted-foreground',
        className,
      )}
      children={props.children}
    />
  );
}

function MessageFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn(
        'flex flex-row max-w-full min-w-0 items-center px-3 text-xs font-medium text-muted-foreground',
        className,
      )}
      children={props.children}
    />
  );
}

export { MessageGroup, Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader };
