import { Pressable, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';
import { cn } from '@octanejs/shadcn/cn';
import { Overlay } from './anchor.tsrx';
import { modalFocus } from './focus-scope.js';
import { presence } from './presence.ts';
import { lockPageScroll } from './scroll-lock.ts';

export function Dialog(props) @{
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);
  const p = presence(props.open, mounted, setMounted, 'bake-pop-out');
  useEffect(() => (props.open ? modalFocus(props['aria-labelledby'] ?? props['aria-label']) : undefined), [props.open]);
  // The page behind does not scroll while it is open (Radix's RemoveScroll).
  useEffect(() => (props.open ? lockPageScroll() : undefined), [props.open]);
  <Overlay open={p.present} onOpenChange={props.onOpenChange}>
    <View
      accessibilityRole={props.role ?? 'dialog'}
      nativeID={props['aria-labelledby'] ? props['aria-labelledby'] + '-surface' : 'command-surface'}
      accessibilityLabel={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      aria-describedby={props['aria-describedby']}
      onAnimationEnd={p.onAnimationEnd}
      class={cn(
        p.state === 'open' ? 'bake-pop' : 'bake-pop-out',
        'inset-0 m-auto h-fit w-[calc(100%-2rem)] max-w-sm flex-col gap-4 overflow-visible rounded-xl border border-foreground/10 bg-popover p-4 text-sm text-popover-foreground',
        'absolute flex',
        props.class,
      )}
    >
      {props.children}
    </View>
  </Overlay>
}

export function DialogHeader(props) @{
  <View class={cn('flex flex-col gap-2', props.class)}>
    {props.children}
  </View>
}

// Upstream's footer bleeds to the content edges with -mx-4 -mb-4 and a muted band.
export function DialogFooter(props) @{
  <View class={cn('-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end', props.class)}>
    {props.children}
  </View>
}

export function DialogTitle(props) @{
  <View nativeID={props.id} class={cn('text-base leading-none font-medium', props.class)}>
    {props.children}
  </View>
}

export function DialogDescription(props) @{
  <View nativeID={props.id} class={cn('text-sm text-muted-foreground', props.class)}>
    {props.children}
  </View>
}

/** The ✕ in the content's top-right corner (upstream's DialogClose with showCloseButton). A
 *  <div role="button">: the Rust core does not draw element children (the icon) of a <button>. */
export function DialogClose(props) @{
  <Pressable
    accessibilityRole="button"
    accessibilityLabel="Close"
    class="absolute top-2 right-2 flex flex-row size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
    onPress={props.onClick}
  >
    <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  </Pressable>
}
