import { View } from '@bake-native/react';
import { cn } from 'cn';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('animate-pulse rounded-md bg-muted', className)} children={props.children} />;
}

export { Skeleton };
