// pnpm exec vitest run packages/testing/src/windows/actions.test.ts
import { describe, expect, test } from 'vitest';
import { KNOWN_LOCATOR_ACTION_KINDS, POINTER_ACTION_KINDS } from '@e2e-dev/core/engine';
import { ACTIONS, createActions, POINTER_ACTIONS } from './actions.ts';
import { createKeyboard } from './keyboard.ts';
import { createPointer } from './pointer.ts';
import { CONTENT, fakeSurface, node } from './fake-surface.test.helper.ts';
import { ROOT_ID } from './tree.ts';

function harness(nodes: ReturnType<typeof node>[], options?: Parameters<typeof fakeSurface>[1]) {
  const fake = fakeSurface(nodes, options);
  const keyboard = createKeyboard(fake.surface);
  return { ...fake, ...createActions(fake.surface, createPointer(fake.surface), keyboard) };
}

const box = { x: 16, y: 140, width: 64, height: 36 };
const NO_LONG_PRESS =
  'bake-windows-engine: longPress: this host has no long press, a mouse button held down is a press. ' +
  'Open the context menu a long press opens on touch with secondaryTap; ' +
  'hold a press in place with screen.swipe({ from: point, to: point, duration })';

describe('the declared kinds', () => {
  test('every declared kind is one the runner knows', () => {
    for (const kind of ACTIONS) expect(KNOWN_LOCATOR_ACTION_KINDS, kind).toContain(kind);
    for (const kind of POINTER_ACTIONS) expect(POINTER_ACTION_KINDS, kind).toContain(kind);
    expect(new Set(ACTIONS).size).toBe(ACTIONS.length);
    expect(new Set(POINTER_ACTIONS).size).toBe(POINTER_ACTIONS.length);
  });
});

describe('what the host cannot do', () => {
  test('a long press on a node is refused with what to do instead, and nothing reaches the app', async () => {
    const { perform, sent, reads } = harness([node('n1', { rect: box, patterns: ['Invoke'] })]);
    await expect(perform({ id: 'n1' }, { kind: 'longPress' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      retryable: false,
      message: NO_LONG_PRESS,
    });
    expect(sent).toEqual([]);
    expect(reads()).toBe(0);
  });

  test('a long press at a point is refused the same way', async () => {
    const { performAt, sent } = harness([]);
    await expect(performAt({ x: 10, y: 10 }, { kind: 'longPress', durationMs: 800 })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      message: NO_LONG_PRESS,
    });
    expect(sent).toEqual([]);
  });

  test('a node with no pattern that sets a state cannot be checked: the refusal says to tap it', async () => {
    const { perform, sent } = harness([node('n1', { rect: box, role: 'checkbox', patterns: ['Invoke'] })]);
    for (const kind of ['check', 'uncheck'])
      await expect(perform({ id: 'n1' }, { kind }), kind).rejects.toMatchObject({
        code: 'UNSUPPORTED_CAPABILITY',
        message:
          `bake-windows-engine: node n1 cannot ${kind}: it has no Toggle or ExpandCollapse pattern, so its state cannot be set. ` +
          'Tap it, and assert the state it then shows',
      });
    expect(sent).toEqual([]);
  });

  test('a closed select lists no options: the refusal says how to select', async () => {
    const { perform } = harness([node('n1', { rect: box, role: 'combobox', patterns: ['ExpandCollapse', 'Value'] })]);
    await expect(perform({ id: 'n1' }, { kind: 'selectOption', value: { label: 'Dark' } })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      message:
        'bake-windows-engine: selectOption({"label":"Dark"}) on node n1: a closed select lists no options here. ' +
        'Select by { value }, or call selectOption on the option itself once the list is open',
    });
  });

  test('a kind the engine does not have is refused with the kinds it takes', async () => {
    const { perform, performAt } = harness([node('n1', { rect: box })]);
    await expect(perform({ id: 'n1' }, { kind: 'pinch' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      message:
        'bake-windows-engine: no pinch action. The engine takes tap, doubleTap, secondaryTap, hover, fill, clear, ' +
        'press, check, uncheck, focus, selectOption, scrollIntoView, swipe, dragTo',
    });
    await expect(performAt({ x: 1, y: 1 }, { kind: 'fill' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      message:
        'bake-windows-engine: no fill at a point. The engine takes tap, doubleTap, secondaryTap, hover, dragTo, ' +
        'swipe, swipeTo there',
    });
  });

  test('the Windows key is refused before the node is given focus', async () => {
    const { perform, sent } = harness([node('n1', { rect: box, focusable: true })]);
    await expect(perform({ id: 'n1' }, { kind: 'press', key: 'Meta+r' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
    });
    expect(sent).toEqual([]);
  });
});

describe('a tap', () => {
  test('a node with a pattern is tapped through UI Automation, wherever it is', async () => {
    for (const pattern of ['Invoke', 'Toggle', 'SelectionItem', 'ExpandCollapse']) {
      const { perform, sent } = harness([node('n4', { patterns: [pattern] })]);
      await perform({ id: 'n4' }, { kind: 'tap' });
      expect(sent, pattern).toEqual([
        { cmd: 'uia-act', hwnd: 77, path: [1, 4], rid: [42, 9001, 4, 500, 4], pattern: 'tap' },
      ]);
    }
  });

  test('a node with none is clicked at its centre, in the client area', async () => {
    const { perform, sent } = harness([node('n4', { rect: box })], { frame: CONTENT });
    await perform({ id: 'n4' }, { kind: 'tap' });
    expect(sent).toEqual([{ cmd: 'click', hwnd: 77, x: 48, y: 192 }]);
  });

  test('a double tap, a secondary tap and a hover go to the centre with the pointer', async () => {
    const { perform, sent } = harness([node('n4', { rect: box, patterns: ['Invoke'] })]);
    await perform({ id: 'n4' }, { kind: 'doubleTap' });
    await perform({ id: 'n4' }, { kind: 'secondaryTap' });
    await perform({ id: 'n4' }, { kind: 'hover' });
    expect(sent).toEqual([
      { cmd: 'click', hwnd: 77, x: 48, y: 158, count: 2 },
      { cmd: 'click', hwnd: 77, x: 48, y: 158, button: 'right' },
      { cmd: 'move', hwnd: 77, x: 48, y: 158 },
    ]);
  });

  test('a disabled node takes no tap', async () => {
    const { perform, sent } = harness([node('n4', { rect: box, patterns: ['Invoke'], disabled: true })]);
    await expect(perform({ id: 'n4' }, { kind: 'tap' })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      message: 'bake-windows-engine: node n4 is disabled: it takes no tap',
    });
    expect(sent).toEqual([]);
  });
});

describe('values and states', () => {
  test('fill and clear set the Value pattern', async () => {
    const { perform, sent } = harness([node('n1', { role: 'textbox', patterns: ['Value'] })]);
    await perform({ id: 'n1' }, { kind: 'fill', value: 'Ada' });
    await perform({ id: 'n1' }, { kind: 'clear' });
    expect(sent.map(({ pattern, value }) => ({ pattern, value }))).toEqual([
      { pattern: 'Value', value: 'Ada' },
      { pattern: 'Value', value: '' },
    ]);
  });

  test('a read-only field, and a node with no value, take no text', async () => {
    const { perform } = harness([
      node('n1', { patterns: ['Value'], readonly: true }),
      node('n2', { patterns: ['Invoke'] }),
    ]);
    await expect(perform({ id: 'n1' }, { kind: 'fill', value: 'x' })).rejects.toThrow(/node n1 is read-only/);
    await expect(perform({ id: 'n2' }, { kind: 'fill', value: 'x' })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      message: expect.stringContaining('takes no text: it has no Value pattern'),
    });
  });

  test('a range takes a number, and one that does not move says what to do instead', async () => {
    const moving = harness([node('n1', { role: 'slider', patterns: ['RangeValue'], range: 0.4 })], {
      on: {
        'uia-act': ({ value }, nodes) => {
          nodes.get('n1')!.range = value;
        },
      },
    });
    await moving.perform({ id: 'n1' }, { kind: 'fill', value: '0.8' });
    expect(moving.sent).toEqual([expect.objectContaining({ cmd: 'uia-act', pattern: 'RangeValue', value: 0.8 })]);

    const stuck = harness([node('n1', { role: 'slider', patterns: ['RangeValue'], range: 0.4 })]);
    await expect(stuck.perform({ id: 'n1' }, { kind: 'fill', value: '0.8' })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
      message: expect.stringContaining(
        'did not take the value 0.8 (it stays 0.4): press arrow keys on it or tap its track',
      ),
    });
  });

  test('check and uncheck set the Toggle pattern; a radio is checked by selecting it', async () => {
    const { perform, sent } = harness([
      node('n1', { role: 'checkbox', patterns: ['Toggle'] }),
      node('n2', { role: 'radio', patterns: ['SelectionItem'] }),
    ]);
    await perform({ id: 'n1' }, { kind: 'check' });
    await perform({ id: 'n1' }, { kind: 'uncheck' });
    await perform({ id: 'n2' }, { kind: 'check' });
    expect(sent.map(({ pattern, value }) => ({ pattern, value }))).toEqual([
      { pattern: 'Toggle', value: true },
      { pattern: 'Toggle', value: false },
      { pattern: 'SelectionItem', value: undefined },
    ]);
  });

  test('a disclosure is expanded by check and collapsed by uncheck', async () => {
    const { perform, sent } = harness([
      node('n1', { role: 'button', patterns: ['Invoke', 'ExpandCollapse'] }),
      node('n2', { role: 'treeitem', patterns: ['SelectionItem', 'ExpandCollapse'] }),
      node('n3', { role: 'switch', patterns: ['Toggle', 'ExpandCollapse'] }),
    ]);
    await perform({ id: 'n1' }, { kind: 'check' });
    await perform({ id: 'n1' }, { kind: 'uncheck' });
    // What a node can be checked by comes first: a tree item is selected, a switch is toggled.
    await perform({ id: 'n2' }, { kind: 'check' });
    await perform({ id: 'n2' }, { kind: 'uncheck' });
    await perform({ id: 'n3' }, { kind: 'check' });
    expect(sent.map(({ path, pattern, value }) => ({ path, pattern, value }))).toEqual([
      { path: [1, 1], pattern: 'ExpandCollapse', value: true },
      { path: [1, 1], pattern: 'ExpandCollapse', value: false },
      { path: [1, 2], pattern: 'SelectionItem', value: undefined },
      { path: [1, 2], pattern: 'ExpandCollapse', value: false },
      { path: [1, 3], pattern: 'Toggle', value: true },
    ]);
  });

  test('an option is selected by itself, a select by value', async () => {
    const { perform, sent } = harness([
      node('n1', { role: 'option', patterns: ['SelectionItem'] }),
      node('n2', { role: 'combobox', patterns: ['Value'] }),
    ]);
    await perform({ id: 'n1' }, { kind: 'selectOption', value: 'Dark' });
    await perform({ id: 'n2' }, { kind: 'selectOption', value: { value: 'dark' } });
    expect(sent.map(({ path, pattern, value }) => ({ path, pattern, value }))).toEqual([
      { path: [1, 1], pattern: 'SelectionItem', value: undefined },
      { path: [1, 2], pattern: 'Value', value: 'dark' },
    ]);
  });

  test('focus sets focus; a key pressed on a node goes to it once it has focus', async () => {
    const { perform, sent } = harness([
      node('n1', { focusable: true }),
      node('n2', { focusable: true, focused: true }),
      node('n3'),
    ]);
    await perform({ id: 'n1' }, { kind: 'focus' });
    await perform({ id: 'n1' }, { kind: 'press', key: 'Enter' });
    await perform({ id: 'n2' }, { kind: 'press', key: 'Enter' });
    await perform({ id: 'n3' }, { kind: 'press', key: 'Shift+Tab' });
    await perform({ id: ROOT_ID }, { kind: 'press', key: 'Escape' });
    expect(sent.map(({ cmd, pattern, vk, modifiers }) => ({ cmd, pattern, vk, modifiers }))).toEqual([
      { cmd: 'uia-act', pattern: 'SetFocus' },
      { cmd: 'uia-act', pattern: 'SetFocus' },
      { cmd: 'key', vk: 0x0d },
      { cmd: 'key', vk: 0x0d },
      { cmd: 'key', vk: 0x09, modifiers: ['Shift'] },
      { cmd: 'key', vk: 0x1b },
    ]);
  });
});

describe('scrolling and dragging', () => {
  test('a swipe turns the wheel over the middle of the node, by half of it', async () => {
    const { perform, sent } = harness([node('n1', { rect: { x: 16, y: 100, width: 370, height: 200 } })], {
      frame: CONTENT,
    });
    await perform({ id: 'n1' }, { kind: 'swipe', direction: 'down' });
    expect(sent).toEqual([{ cmd: 'wheel', hwnd: 77, x: 201, y: 234, dx: 0, dy: -167 }]);
  });

  test('a swipe on the root turns the wheel over the middle of the viewport', async () => {
    const { perform, sent } = harness([], { frame: CONTENT });
    await perform({ id: ROOT_ID }, { kind: 'swipe', direction: 'up', momentum: 'slow' });
    // 874 * 0.75 = 656 DIPs up, over (201, 437) of the viewport.
    expect(sent).toEqual([{ cmd: 'wheel', hwnd: 77, x: 201, y: 471, dx: 0, dy: 1093 }]);
  });

  test('a node outside the viewport is not swiped', async () => {
    const { perform } = harness([node('n1', { rect: { x: 0, y: 2000, width: 100, height: 100 } })]);
    await expect(perform({ id: 'n1' }, { kind: 'swipe', direction: 'down' })).rejects.toMatchObject({
      code: 'NOT_ACTIONABLE',
    });
  });

  test('a drag to another node holds at the first, then moves to the second', async () => {
    const { perform, sent } = harness([
      node('n1', { rect: { x: 0, y: 0, width: 40, height: 40 } }),
      node('n2', { rect: { x: 0, y: 200, width: 40, height: 40 } }),
    ]);
    await perform({ id: 'n1' }, { kind: 'dragTo', target: { id: 'n2' } });
    expect(sent).toEqual([
      {
        cmd: 'drag',
        hwnd: 77,
        path: [
          { x: 20, y: 20 },
          { x: 20, y: 220 },
        ],
        holdMs: 150,
        stepMs: 12,
      },
    ]);
  });
});

describe('at a point', () => {
  test('taps, a hover, a drag and a swipe between two points go to the point as given', async () => {
    const { performAt, sent } = harness([], { frame: CONTENT });
    const point = { x: 100, y: 100 };
    await performAt(point, { kind: 'tap' });
    await performAt(point, { kind: 'doubleTap' });
    await performAt(point, { kind: 'secondaryTap' });
    await performAt(point, { kind: 'hover' });
    await performAt(point, { kind: 'dragTo', target: { x: 100, y: 180 } });
    await performAt(point, { kind: 'swipeTo', target: { x: 100, y: 180 }, durationMs: 100 });
    await performAt(point, { kind: 'swipeTo', target: point, durationMs: 900 });
    expect(sent).toEqual([
      { cmd: 'click', hwnd: 77, x: 100, y: 134 },
      { cmd: 'click', hwnd: 77, x: 100, y: 134, count: 2 },
      { cmd: 'click', hwnd: 77, x: 100, y: 134, button: 'right' },
      { cmd: 'move', hwnd: 77, x: 100, y: 134 },
      expect.objectContaining({ cmd: 'drag', holdMs: 150, stepMs: 30 }),
      expect.objectContaining({ cmd: 'drag', holdMs: 0, stepMs: 10 }),
      // A swipe from a point to itself holds the press there for the duration.
      {
        cmd: 'drag',
        hwnd: 77,
        path: [
          { x: 100, y: 134 },
          { x: 100, y: 134 },
        ],
        holdMs: 0,
        stepMs: 900,
      },
    ]);
  });

  test('a swipe in a direction turns the wheel at the point, by a share of the viewport', async () => {
    const { performAt, sent } = harness([], { frame: CONTENT });
    await performAt({ x: 100, y: 100 }, { kind: 'swipe', direction: 'down' });
    expect(sent).toEqual([{ cmd: 'wheel', hwnd: 77, x: 100, y: 134, dx: 0, dy: -728 }]);
  });
});
