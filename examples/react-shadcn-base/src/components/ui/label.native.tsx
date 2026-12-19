import { View, type ViewProps } from '@bake-native/react';
import { cn } from 'cn';

export function Label({ className, children }: ViewProps & { htmlFor?: string }) {
  return (
    <View className={cn('flex flex-row items-center gap-2 text-sm font-medium', className)} children={children} />
  );
}
