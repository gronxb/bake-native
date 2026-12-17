// `vaul` (1.x) on native targets: built on @radix-ui/react-dialog (which runs natively through
// @bake-native/react's Radix modules) with vaul's `data-vaul-*` attributes, `direction`,
// `dismissible` and `onClose`. Drag-to-dismiss, snap points, background scaling, nested drawers
// and custom portal containers fail closed rather than silently doing nothing.
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { jsx, jsxs } from 'react/jsx-runtime';

const DIRECTIONS = new Set(['top', 'bottom', 'left', 'right']);

const DrawerContext = React.createContext({
  direction: 'bottom',
  dismissible: true,
  open: true,
});

function unsupported(name, reason, instead) {
  throw new Error(`vaul ${name} is not supported on native targets: ${reason}. Instead: ${instead}.`);
}

function compose(original, ours) {
  return (event) => {
    original?.(event);
    if (!event.defaultPrevented) ours(event);
  };
}

export function Root({
  open,
  defaultOpen,
  onOpenChange,
  onClose,
  direction = 'bottom',
  modal = true,
  dismissible = true,
  // Browser-only / drag / snap-point options: fail closed when explicitly enabled or provided.
  snapPoints,
  activeSnapPoint,
  setActiveSnapPoint,
  fadeFromIndex,
  snapToSequentialPoint,
  shouldScaleBackground,
  setBackgroundColorOnScale,
  onDrag,
  onRelease,
  closeThreshold,
  handleOnly,
  scrollLockTimeout,
  fixed,
  nested,
  onAnimationEnd,
  container,
  noBodyStyles: _noBodyStyles,
  disablePreventScroll: _disablePreventScroll,
  preventScrollRestoration: _preventScrollRestoration,
  repositionInputs: _repositionInputs,
  autoFocus: _autoFocus,
  children,
  ...rest
}) {
  if (!DIRECTIONS.has(direction)) {
    unsupported(
      `direction="${direction}"`,
      'Drawer direction must be one of "top", "bottom", "left", or "right"',
      'pass direction="bottom" | "top" | "left" | "right"',
    );
  }
  if (snapPoints !== undefined)
    unsupported('snapPoints', 'snap points require drag physics not implemented on native targets', 'omit snapPoints');
  if (activeSnapPoint !== undefined)
    unsupported('activeSnapPoint', 'snap points are not implemented on native targets', 'omit activeSnapPoint');
  if (setActiveSnapPoint !== undefined)
    unsupported('setActiveSnapPoint', 'snap points are not implemented on native targets', 'omit setActiveSnapPoint');
  if (fadeFromIndex !== undefined)
    unsupported('fadeFromIndex', 'snap points are not implemented on native targets', 'omit fadeFromIndex');
  if (snapToSequentialPoint)
    unsupported(
      'snapToSequentialPoint',
      'snap points are not implemented on native targets',
      'omit snapToSequentialPoint',
    );
  if (shouldScaleBackground)
    unsupported(
      'shouldScaleBackground',
      'scaling a [vaul-drawer-wrapper] background is not implemented on native targets',
      'omit shouldScaleBackground',
    );
  if (setBackgroundColorOnScale !== undefined)
    unsupported(
      'setBackgroundColorOnScale',
      'background scaling is not implemented on native targets',
      'omit setBackgroundColorOnScale',
    );
  if (onDrag !== undefined)
    unsupported(
      'onDrag',
      'drag-to-dismiss is not implemented on native targets',
      'close via overlay, Escape/Back, or Drawer.Close',
    );
  if (onRelease !== undefined)
    unsupported('onRelease', 'drag-to-dismiss is not implemented on native targets', 'use onOpenChange or onClose');
  if (closeThreshold !== undefined)
    unsupported('closeThreshold', 'drag-to-dismiss is not implemented on native targets', 'omit closeThreshold');
  if (handleOnly) unsupported('handleOnly', 'drag-to-dismiss is not implemented on native targets', 'omit handleOnly');
  if (scrollLockTimeout !== undefined)
    unsupported('scrollLockTimeout', 'drag-to-dismiss is not implemented on native targets', 'omit scrollLockTimeout');
  if (fixed) unsupported('fixed', 'fixed keyboard height repositioning is browser-specific', 'omit fixed');
  if (nested)
    unsupported(
      'nested',
      'nested drawer scaling is not implemented on native targets',
      'use a separate Drawer.Root or Dialog',
    );
  if (onAnimationEnd !== undefined)
    unsupported(
      'onAnimationEnd',
      'drawer animation-end callbacks are not implemented on native targets',
      'use onOpenChange or onClose',
    );
  if (container != null)
    unsupported('container', 'native portals always render at the root of the tree', 'omit container');

  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(Boolean(defaultOpen));
  const isOpen = open !== undefined ? Boolean(open) : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (nextOpen) => {
      if (!nextOpen && !dismissible && open === undefined) return;
      if (open === undefined) setUncontrolledOpen(Boolean(nextOpen));
      onOpenChange?.(nextOpen);
      if (!nextOpen) onClose?.();
    },
    [dismissible, onOpenChange, onClose, open],
  );

  const contextValue = React.useMemo(
    () => ({ direction, dismissible, open: isOpen }),
    [direction, dismissible, isOpen],
  );

  return jsx(DrawerContext.Provider, {
    value: contextValue,
    children: jsx(DialogPrimitive.Root, {
      open,
      defaultOpen,
      onOpenChange: handleOpenChange,
      modal,
      ...rest,
      children,
    }),
  });
}

export function NestedRoot() {
  unsupported(
    'Drawer.NestedRoot',
    'nested drawer scaling is not implemented on native targets',
    'use a separate Drawer.Root or Dialog',
  );
}

export function Portal({ container, ...props }) {
  if (container != null) {
    unsupported('Drawer.Portal container', 'native portals always render at the root of the tree', 'omit container');
  }
  return jsx(DialogPrimitive.Portal, props);
}

export const Overlay = React.forwardRef(function Overlay(props, ref) {
  const { open } = React.useContext(DrawerContext);
  // Radix DialogOverlay injects inline `pointerEvents: 'auto'`. Clear it while closing so a
  // fading-out scrim never intercepts taps to the page after the drawer content has dismissed.
  const style = open ? props.style : { pointerEvents: 'none', ...props.style };
  return jsx(DialogPrimitive.Overlay, { 'data-vaul-overlay': '', ...props, style, ref });
});

export const Content = React.forwardRef(function Content(
  { onEscapeKeyDown, onPointerDownOutside, onInteractOutside, ...props },
  ref,
) {
  const { direction, dismissible } = React.useContext(DrawerContext);
  const block = (event) => {
    if (!dismissible) event.preventDefault();
  };
  return jsx(DialogPrimitive.Content, {
    'data-vaul-drawer': '',
    'data-vaul-drawer-direction': direction,
    onEscapeKeyDown: compose(onEscapeKeyDown, block),
    onPointerDownOutside: compose(onPointerDownOutside, block),
    onInteractOutside: compose(onInteractOutside, block),
    ...props,
    ref,
  });
});

export const Handle = React.forwardRef(function Handle({ preventCycle, children, ...props }, ref) {
  if (preventCycle) {
    unsupported('Drawer.Handle preventCycle', 'snap points are not implemented on native targets', 'omit preventCycle');
  }
  return jsxs('div', {
    'data-vaul-handle': '',
    'aria-hidden': 'true',
    ...props,
    ref,
    children: [jsx('span', { 'data-vaul-handle-hitarea': '', 'aria-hidden': 'true' }), children],
  });
});

export const Drawer = {
  Root,
  NestedRoot,
  Content,
  Overlay,
  Trigger: DialogPrimitive.Trigger,
  Portal,
  Handle,
  Close: DialogPrimitive.Close,
  Title: DialogPrimitive.Title,
  Description: DialogPrimitive.Description,
};
