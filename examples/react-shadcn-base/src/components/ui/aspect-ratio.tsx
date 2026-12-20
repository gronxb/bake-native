import { View } from '@bake-native/react';
import { cn } from 'cn';

function AspectRatio({ ratio, className, ...props }: React.ComponentProps<'div'> & { ratio: number }) {
  return <View style={{ aspectRatio: ratio }} className={cn('relative', className)} children={props.children} />;
}

export { AspectRatio };
