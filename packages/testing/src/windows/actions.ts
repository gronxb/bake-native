// What a test does to a node (`perform`) or at a point (`performAt`).
//
// A node that has a UI Automation pattern is tapped through it (Invoke, Toggle, SelectionItem,
// ExpandCollapse), any other node with a click at its centre. check / uncheck set a state and
// do not flip one: Toggle to on or off, a radio or a tab by selecting it, a disclosure by
// expanding or collapsing it (ExpandCollapse). A swipe in a direction turns the
// wheel (`down` shows what is below); a swipe or drag between two points is a mouse drag, which
// moves what follows the pointer and does not pan a list.
import { setTimeout as sleep } from 'node:timers/promises';
import { fail, unsupported } from './errors.ts';
import { centreOf, hasArea, intersect, type Point, swipeScroll } from './geometry.ts';
import type { Keyboard } from './keyboard.ts';
import { keyMessage } from './keys.ts';
import { boundIn, type Pointer } from './pointer.ts';
import { FRAME_PAUSE_MS, type Surface } from './surface.ts';
import { type Binding, ROOT_ID } from './tree.ts';

/** The node actions the engine declares. `longPress` is declared to be refused with what to do instead. */
export const ACTIONS = [
  'tap',
  'doubleTap',
  'secondaryTap',
  'longPress',
  'hover',
  'fill',
  'clear',
  'press',
  'check',
  'uncheck',
  'focus',
  'selectOption',
  'scrollIntoView',
  'swipe',
  'dragTo',
] as const;
/** The actions at a point. */
export const POINTER_ACTIONS = [
  'tap',
  'doubleTap',
  'secondaryTap',
  'longPress',
  'hover',
  'dragTo',
  'swipe',
  'swipeTo',
] as const;

/** What a refusal of an unknown kind lists: the kinds the engine carries out. */
const carriedOut = (kinds: readonly string[]) => kinds.filter((kind) => kind !== 'longPress').join(', ');

const TAP_PATTERNS = ['Invoke', 'Toggle', 'SelectionItem', 'ExpandCollapse'];
const DRAG_HOLD_MS = 150;
const SWIPE_MS = 300;

/** A pointer has no long press: the host takes a held button as a press. */
const noLongPress = () =>
  unsupported(
    'longPress: this host has no long press, a mouse button held down is a press',
    'Open the context menu a long press opens on touch with secondaryTap; hold a press in place with screen.swipe({ from: point, to: point, duration })',
  );

export function createActions(surface: Surface, pointer: Pointer, keyboard: Keyboard) {
  const bound = async (ref: { id: string }) => boundIn(await surface.read(), ref);

  const act = async (node: Binding, pattern: string, value?: unknown) => {
    await surface.probe('uia-act', {
      hwnd: surface.hwnd(),
      path: node.path,
      ...(node.rid ? { rid: node.rid } : {}),
      pattern,
      ...(value === undefined ? {} : { value }),
    });
    await sleep(FRAME_PAUSE_MS);
  };

  const enabled = (node: Binding, what: string) => {
    if (node.disabled) throw fail('NOT_ACTIONABLE', `node ${node.id} is disabled: it takes no ${what}`);
    return node;
  };

  const setValue = async (ref: { id: string }, value: string) => {
    const node = enabled(await bound(ref), 'text');
    if (node.patterns.includes('Value')) {
      if (node.readonly) throw fail('NOT_ACTIONABLE', `node ${ref.id} is read-only`);
      return act(node, 'Value', value);
    }
    if (node.patterns.includes('RangeValue') && value.trim() !== '' && Number.isFinite(Number(value))) {
      await act(node, 'RangeValue', Number(value));
      // The pattern answers before the host acts, and a slider that is only a role takes no
      // value from it: one that still reads as before did not move.
      for (let i = 0; i < 10; i += 1) {
        const now = (await bound(ref)).range;
        if (now === undefined || now === Number(value) || now !== node.range) return;
        await sleep(FRAME_PAUSE_MS);
      }
      throw fail(
        'NOT_ACTIONABLE',
        `node ${ref.id} did not take the value ${value} (it stays ${node.range}): press arrow keys on it or tap its track`,
      );
    }
    throw fail('NOT_ACTIONABLE', `node ${ref.id} takes no text: it has no Value pattern`);
  };

  const perform = async (ref: { id: string }, action: any, context?: any) => {
    switch (action.kind) {
      case 'tap': {
        const node = enabled(await bound(ref), 'tap');
        if (TAP_PATTERNS.some((pattern) => node.patterns.includes(pattern))) return act(node, 'tap');
        return pointer.click((await pointer.aim(ref, context)).point);
      }
      case 'doubleTap':
        return pointer.click((await pointer.aim(ref, context)).point, { count: 2 });
      case 'secondaryTap':
        return pointer.click((await pointer.aim(ref, context)).point, { button: 'right' });
      case 'longPress':
        throw noLongPress();
      case 'hover':
        return pointer.move((await pointer.aim(ref, context)).point);
      case 'fill':
        return setValue(ref, String(action.value));
      case 'clear':
        return setValue(ref, '');
      case 'press': {
        keyMessage(action.key);
        const node = await bound(ref);
        // The key goes to what has focus: the node takes it first when it can.
        if (ref.id !== ROOT_ID && !node.focused && node.focusable && !node.disabled) await act(node, 'SetFocus');
        return keyboard.press(action.key);
      }
      case 'check':
      case 'uncheck': {
        const node = enabled(await bound(ref), action.kind);
        const on = action.kind === 'check';
        if (node.patterns.includes('Toggle')) return act(node, 'Toggle', on);
        if (on && node.patterns.includes('SelectionItem')) return act(node, 'SelectionItem');
        // A disclosure has no checked state: the state it has to set is whether it is expanded.
        if (node.patterns.includes('ExpandCollapse')) return act(node, 'ExpandCollapse', on);
        throw unsupported(
          `node ${ref.id} cannot ${action.kind}: it has no Toggle or ExpandCollapse pattern, so its state cannot be set`,
          'Tap it, and assert the state it then shows',
        );
      }
      case 'focus':
        return act(enabled(await bound(ref), 'focus'), 'SetFocus');
      case 'selectOption': {
        const node = enabled(await bound(ref), 'selection');
        const option = action.value;
        if (node.patterns.includes('SelectionItem') && typeof option !== 'object') return act(node, 'SelectionItem');
        if (node.patterns.includes('Value') && typeof option === 'object' && typeof option.value === 'string')
          return act(node, 'Value', option.value);
        throw unsupported(
          `selectOption(${JSON.stringify(option)}) on node ${ref.id}: a closed select lists no options here`,
          'Select by { value }, or call selectOption on the option itself once the list is open',
        );
      }
      case 'scrollIntoView':
        return pointer.scrollIntoView(ref, context);
      case 'swipe': {
        // On the root this is the viewport swipe: the wheel turns over the middle of the viewport.
        const seen = await surface.read();
        const view = { x: 0, y: 0, ...seen.viewport };
        const box = ref.id === ROOT_ID ? view : intersect(boundIn(seen, ref).rect ?? view, view);
        if (!hasArea(box)) throw fail('NOT_ACTIONABLE', `node ${ref.id} is not in the window to swipe`);
        return pointer.scrollAt(centreOf(box), swipeScroll(action.direction, action.momentum, box));
      }
      case 'dragTo': {
        const from = (await pointer.aim(ref, context)).point;
        const to = (await pointer.aim(action.target, context)).point;
        return pointer.drag(from, to, SWIPE_MS, DRAG_HOLD_MS);
      }
      default:
        throw unsupported(`no ${action.kind} action`, `The engine takes ${carriedOut(ACTIONS)}`);
    }
  };

  const performAt = async (point: Point, action: any) => {
    switch (action.kind) {
      case 'tap':
        return pointer.click(point);
      case 'doubleTap':
        return pointer.click(point, { count: 2 });
      case 'secondaryTap':
        return pointer.click(point, { button: 'right' });
      case 'longPress':
        throw noLongPress();
      case 'hover':
        return pointer.move(point);
      case 'dragTo':
        return pointer.drag(point, action.target, SWIPE_MS, DRAG_HOLD_MS);
      case 'swipeTo':
        return pointer.drag(point, action.target, action.durationMs ?? SWIPE_MS, 0);
      case 'swipe':
        return pointer.scrollAt(point, swipeScroll(action.direction, action.momentum, (await surface.read()).viewport));
      default:
        throw unsupported(`no ${action.kind} at a point`, `The engine takes ${carriedOut(POINTER_ACTIONS)} there`);
    }
  };

  return { perform, performAt };
}
