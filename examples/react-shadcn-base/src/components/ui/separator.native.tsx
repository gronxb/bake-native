import { View } from '@bake-native/react';
import { cn } from 'cn';

export function Separator({
  className,
  orientation = 'horizontal',
}: {
  className?: string;
  orientation?: 'horizontal' | 'vertical';
}) {
  return (
    <View
      role="separator"
      className={cn('shrink-0 bg-border', orientation === 'vertical' ? 'w-px self-stretch' : 'h-px w-full', className)}
    />
  );
}
