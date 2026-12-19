import { Text } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Kbd (radix base). Classes verbatim except: no fit-content width (web-only) and
// no pointer-events none (not on Android; nothing under it takes taps).
export function Kbd(props) @{
  <Text class={cn('flex flex-row h-5 min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none', props.class)}>
    {props.children}
  </Text>
}
