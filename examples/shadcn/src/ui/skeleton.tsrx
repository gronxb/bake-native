import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Skeleton (radix base): upstream's classes, a pulsing muted block. Hidden from
// assistive technology; the loading region says so (aria-busy is not a native
// attribute yet, so the screen shows a label).
export function Skeleton(props) @{
  <View aria-hidden="true" class={cn('animate-pulse rounded-md bg-accent', props.class)} />
}
