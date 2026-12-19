import { View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';
import { cn } from '@octanejs/shadcn/cn';
import { Overlay } from './anchor.tsrx';
import { modalFocus } from './focus-scope.js';
import { presence } from './presence.ts';
import { lockPageScroll } from './scroll-lock.ts';

export function Sheet(props) @{
  const side = props.side ?? 'right';
  const exit = side === 'right' ? 'bake-slide-right-out' : side === 'left' ? 'bake-slide-left-out' : 'bake-slide-down-out';
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);
  const p = presence(props.open, mounted, setMounted, exit);
  const closing = p.state === 'closed';
  useEffect(() => (props.open ? modalFocus(props['aria-labelledby'] ?? props['aria-label']) : undefined), [props.open]);
  // The page behind does not scroll while it is open (Radix's RemoveScroll).
  useEffect(() => (props.open ? lockPageScroll() : undefined), [props.open]);
  <Overlay open={p.present} onOpenChange={props.onOpenChange}>
    <View
      accessibilityRole="dialog"
      nativeID={props['aria-labelledby'] ? props['aria-labelledby'] + '-surface' : 'command-surface'}
      accessibilityLabel={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      aria-describedby={props['aria-describedby']}
      onAnimationEnd={p.onAnimationEnd}
      class={cn(
        'm-0 flex-col gap-4 overflow-visible border-0 bg-popover p-0 text-sm text-popover-foreground',
        side === 'right' ? 'inset-y-0 right-0 left-auto h-full w-3/4 border-l pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:max-w-sm' : '',
        side === 'left' ? 'inset-y-0 left-0 right-auto h-full w-3/4 border-r pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:max-w-xs' : '',
        'absolute flex',
        side === 'bottom' ? 'inset-x-0 top-auto bottom-0 mx-auto max-h-[80%] w-full max-w-lg rounded-t-xl border-t pb-[env(safe-area-inset-bottom)]' : '',
        closing ? exit : side === 'right' ? 'bake-slide-right' : side === 'left' ? 'bake-slide-left' : 'bake-slide-up',
        props.class,
      )}
    >
      @if (side === 'bottom') {
        <View class="mx-auto mt-3 h-1.5 w-[100px] shrink-0 rounded-full bg-muted" />
      }
      {props.children}
    </View>
  </Overlay>
}

export function SheetHeader(props) @{
  <View class={cn('flex flex-col gap-0.5 p-4', props.class)}>
    {props.children}
  </View>
}

export function SheetFooter(props) @{
  <View class={cn('mt-auto flex flex-col gap-2 p-4', props.class)}>
    {props.children}
  </View>
}

export function SheetTitle(props) @{
  <View nativeID={props.id} class={cn('text-base font-medium text-foreground', props.class)}>
    {props.children}
  </View>
}

export function SheetDescription(props) @{
  <View nativeID={props.id} class={cn('text-sm text-muted-foreground', props.class)}>
    {props.children}
  </View>
}
