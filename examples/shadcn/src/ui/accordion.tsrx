import { Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';
import { cn } from '@octanejs/shadcn/cn';
import { presence } from './presence.ts';

export function Accordion(props) @{
  <View class={cn('flex w-full flex-col', props.class)}>
    {props.children}
  </View>
}

export function AccordionItem(props) @{
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);
  const p = presence(props.open, mounted, setMounted, 'bake-accordion-up');
  const [height, setHeight] = useState(0);
  // Radix does not animate an item that is open when it mounts.
  const [mountedOpen, setMountedOpen] = useState(props.open);
  useEffect(() => {
    if (!props.open) setMountedOpen(false);
  }, [props.open]);
  <View class={cn('border-b last:border-b-0', props.class)}>
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.open }}
      nativeID={props.id + '-trigger'}
      class="group/accordion-trigger relative flex flex-row flex-1 items-start justify-between gap-4 rounded-lg border border-transparent py-2.5 text-left text-sm font-medium transition-all outline-none hover:underline focus-visible:border-ring"
      onPress={props.onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') props.onToggle(); }}
    >
      <Text>{props.title}</Text>
      <svg
        class={cn('size-4 shrink-0 text-muted-foreground transition-transform', props.open ? 'rotate-180' : '')}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </Pressable>
    @if (p.present) {
      <View
        accessibilityRole="region"
        aria-labelledby={props.id + '-trigger'}
        class={cn('overflow-hidden text-sm', p.state === 'closed' ? 'bake-accordion-up' : mountedOpen ? '' : 'bake-accordion-down')}
        style={{ '--radix-accordion-content-height': height + 'px' }}
        onAnimationEnd={p.onAnimationEnd}
      >
        <View
          class="pt-0 pb-2.5 text-muted-foreground"
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        >
          {props.children}
        </View>
      </View>
    }
  </View>
}
