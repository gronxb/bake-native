import { Modal, Pressable, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';
import { cn } from '@octanejs/shadcn/cn';

// Keep the trigger's measured bounds across renders. Pointer events refresh viewport coordinates after a scroll.
export function useAnchor() {
  return useRef(null);
}

export function Anchor(props) @{
  const measure = (event) => {
    const rect = event.currentTarget?.getBoundingClientRect?.();
    if (rect) props.anchor.current = rect;
  };
  <Pressable
    accessibilityLabel={props.label}
    aria-haspopup={props.label ? 'menu' : undefined}
    accessibilityState={props.label ? { expanded: props.expanded } : undefined}
    onPointerDown={(event) => {
      measure(event);
      if (event.button === 2) props.onContextMenu?.();
    }}
    onFocus={measure}
    class={cn('flex flex-row', props.class)}
    onLayout={(e) => { props.anchor.current = e.nativeEvent.layout; }}
    onPress={props.onClick}
    onLongPress={props.onContextMenu}
    onPointerEnter={props.onHover ? () => props.onHover(true) : undefined}
    onPointerLeave={props.onHover ? () => props.onHover(false) : undefined}
  >
    {props.children}
  </Pressable>
}

export function Overlay(props) @{
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const measure = ({ nativeEvent: { layout } }) => {
    if (layout.width !== viewport.width || layout.height !== viewport.height) setViewport(layout);
  };
  const rect = props.open && props.anchor?.current;
  const below = rect ? rect.y + rect.height + 4 : 0;
  const alignEnd = props.align === 'end';
  const above = rect && viewport.height > 0 && below + 240 > viewport.height && rect.y > viewport.height - below;
  const dismiss = () => props.onOpenChange?.(false);
  <Modal visible={!!props.open} transparent onRequestClose={dismiss} onKeyDown={(e) => { if (e.key === 'Escape') dismiss(); }}>
    <View class="relative flex flex-1 flex-col" onLayout={measure}>
      <Pressable
        class={props.anchor ? 'absolute inset-0' : 'absolute inset-0 bg-black/40'}
        accessibilityLabel="Dismiss"
        onPress={dismiss}
      />
      @if (rect) {
        <View class="absolute" style={{
          top: above ? undefined : below,
          bottom: above ? viewport.height - rect.y + 4 : undefined,
          left: alignEnd ? undefined : rect.x,
          right: alignEnd ? Math.max(4, viewport.width - rect.x - rect.width) : undefined,
        }}>
          {props.children}
        </View>
      } @else {
        <>{props.children}</>
      }
    </View>
  </Modal>
}
