import { Modal, Pressable, View } from '@bake-native/octane';
import { useLayoutEffect, useRef, useState } from 'octane';
import { cn } from '@octanejs/shadcn/cn';

// Holds the anchor Pressable's ViewRef so Overlay measures its live window bounds on demand.
export function useAnchor() {
  return useRef(null);
}

export function Anchor(props) @{
  <Pressable
    ref={props.anchor}
    accessibilityLabel={props.label}
    aria-haspopup={props.label ? 'menu' : undefined}
    accessibilityState={props.label ? { expanded: props.expanded } : undefined}
    onPointerDown={props.onContextMenu ? (event) => {
      if (event.button === 2) props.onContextMenu();
    } : undefined}
    class={cn('flex flex-row', props.class)}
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
  const [rect, setRect] = useState(null);
  useLayoutEffect(() => {
    if (!props.open || !props.anchor) {
      setRect(null);
      return;
    }
    props.anchor.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 || height > 0) setRect({ x, y, width, height });
    });
  }, [props.open, props.anchor]);
  const measure = ({ nativeEvent: { layout } }) => {
    if (layout.width !== viewport.width || layout.height !== viewport.height) setViewport(layout);
  };
  const active = props.open && rect;
  const below = active ? active.y + active.height + 4 : 0;
  const alignEnd = props.align === 'end';
  const above = active && viewport.height > 0 && below + 240 > viewport.height && active.y > viewport.height - below;
  const dismiss = () => props.onOpenChange?.(false);
  <Modal visible={!!props.open} backdropColor={props.anchor ? 'transparent' : 'rgba(0, 0, 0, 0.4)'} onRequestClose={dismiss}>
    <View class="relative flex flex-1 flex-col" onLayout={measure}>
      <Pressable
        tabIndex={-1}
        class="absolute inset-0"
        accessibilityLabel="Dismiss"
        onPress={dismiss}
      />
      @if (props.anchor) {
        @if (active) {
          <View class="absolute" style={{
            top: above ? undefined : below,
            bottom: above ? viewport.height - active.y + 4 : undefined,
            left: alignEnd ? undefined : active.x,
            right: alignEnd ? Math.max(4, viewport.width - active.x - active.width) : undefined,
          }}>
            {props.children}
          </View>
        }
      } @else {
        <>{props.children}</>
      }
    </View>
  </Modal>
}
