import { View } from '@bake-native/react';
import { cn } from 'cn';

function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <View
      className={cn(
        'pointer-events-none flex flex-row h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none',
        className,
      )}
      children={props.children}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex flex-row items-center gap-1', className)} children={props.children} />;
}

export { Kbd, KbdGroup };
