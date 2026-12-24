import {
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_SUBMIT,
  HANDLER_WHEEL,
} from '@bake-native/core/host';

/**
 * Handlers whose events only a user triggers: tapping, typing, scrolling, focusing or dismissing.
 * The `'interaction'` shell wakes on any event the host dispatches, so a baked node carrying one of
 * these can start the app. Layout, load, animation and transition events fire without input, and
 * `frame.baked` keeps only the low 16 handler bits (baked-format.js), so `wheel` never reaches it.
 */
export const INTERACTIVE_HANDLERS =
  (HANDLER_PRESS |
    HANDLER_SCROLL |
    HANDLER_INPUT |
    HANDLER_CHANGE |
    HANDLER_FOCUS |
    HANDLER_BLUR |
    HANDLER_KEY |
    HANDLER_POINTER |
    HANDLER_SUBMIT |
    HANDLER_DISMISS) &
  0xffff;

export interface InteractionBakedNode {
  handlers?: number;
  removed?: boolean;
  children?: InteractionBakedNode[];
}

/** Whether a baked tree has a node whose user input reaches the shell (a button, field, scroller…). */
export const hasInteractiveNode = (root: InteractionBakedNode | undefined): boolean =>
  hasHandler(root, INTERACTIVE_HANDLERS);

/** Whether a baked tree has a node that listens to `wheel`. */
export const hasWheelNode = (root: InteractionBakedNode | undefined): boolean => hasHandler(root, HANDLER_WHEEL);

function hasHandler(root: InteractionBakedNode | undefined, mask: number): boolean {
  const stack = [...(root?.children ?? [])];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.removed) continue;
    if ((node.handlers ?? 0) & mask) return true;
    stack.push(...(node.children ?? []));
  }
  return false;
}

const screenList = (screens: string[]) => screens.map((s) => (s ? `screen '${s}'` : 'the first screen')).join(', ');

/** The warning for baked screens whose `onWheel` cannot start the app (see INTERACTIVE_HANDLERS), or null. */
export function interactionWheelWarning(target: string, screens: string[]): string | null {
  // The iOS host sends no wheel events at all.
  if (!screens.length || target === 'ios') return null;
  return (
    `warning: resumable: 'interaction' does not start the app on a mouse wheel or trackpad scroll, so onWheel on ` +
    `${screenList(screens)} for ${target} does nothing until another input starts it. ` +
    'Use resumable: true in bake.config.ts if the wheel must work first.'
  );
}

/**
 * `resumable: 'interaction'` starts the app on the first input, so a baked screen with nothing
 * to press or type into would never start. Returns the error for those screens ('' is the
 * single-screen app's frame), or null.
 */
export function interactionWakeError(target: string, inert: string[]): Error | null {
  if (!inert.length) return null;
  return new Error(
    `resumable: 'interaction' needs an interactive element on every baked screen, but ${screenList(inert)} for ${target} ` +
      'has no element with a press, input, scroll, focus or key handler, so no input could start the app. ' +
      'Use resumable: true (start right after the baked frame) ' +
      'in bake.config.ts, or add an interactive element.',
  );
}
