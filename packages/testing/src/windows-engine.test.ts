// pnpm exec vitest run packages/testing/src/windows-engine.test.ts
// The Windows engine's pure parts: the UI Automation tree as an observation, the options and the
// launch they make, keys, typed text, the wheel and swipe arithmetic, and the manifest the target
// declares (describeEngine of the same engine the server serves).
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { describeEngine, OBSERVED_NAME_LIMIT, OBSERVED_TEXT_LIMIT, resolveExpression } from '@e2e-dev/core/engine';
import {
  bakeWindowsHost,
  checkOptions,
  keyMessage,
  launchPlan,
  nearestPoint,
  ROOT_ID,
  scrollToward,
  swipeScroll,
  typedParts,
  uiaToSemantic,
  wheelUnits,
  windowsEngine,
} from './windows-engine.ts';

// A window as the probe's `uia-tree` reports the desktop host: the system title bar first, then
// the page. Runtime ids are the window's (42, hwnd) and the provider's own.
const rid = (n: number) => [42, 9001, 4, 500, n];
const uia = {
  type: 'Document',
  name: 'BakeNative Desktop',
  rid: [42, 9001],
  rect: { x: 0, y: 0, width: 402, height: 908 },
  focused: true,
  children: [
    {
      type: 'TitleBar',
      name: '',
      id: 'TitleBar',
      children: [{ type: 'Button', name: 'Close', id: 'Close', patterns: ['Invoke'] }],
    },
    {
      type: 'Group',
      aria: 'main',
      name: '',
      rid: rid(1),
      rect: { x: 0, y: 34, width: 402, height: 1692 },
      children: [
        { type: 'Text', aria: 'heading', name: 'Settings', level: 1, rid: rid(2) },
        { type: 'Group', aria: 'paragraph', name: 'Pressed 0 times', id: 'count', live: 'polite', rid: rid(3) },
        {
          type: 'Button',
          aria: 'button',
          name: 'Save',
          rid: rid(4),
          rect: { x: 16, y: 174, width: 65, height: 36 },
          patterns: ['Invoke'],
          focusable: true,
          children: [{ type: 'Text', aria: 'text', name: 'Save', rid: rid(5) }],
        },
        { type: 'Button', aria: 'button', name: 'Bold', rid: rid(6), patterns: ['Invoke', 'Toggle'], toggle: 1 },
        { type: 'Button', aria: 'button', name: 'Disabled', rid: rid(7), patterns: ['Invoke'], disabled: true },
        { type: 'Text', aria: 'text', name: 'Notifications', rid: rid(8) },
        { type: 'CheckBox', aria: 'switch', name: 'Notifications', rid: rid(9), patterns: ['Toggle'], toggle: 0 },
        {
          type: 'CheckBox',
          aria: 'checkbox',
          name: 'Remember me',
          id: 'remember',
          rid: rid(10),
          patterns: ['Toggle'],
          toggle: 1,
          children: [{ type: 'Image', aria: 'img', name: '', rid: rid(11) }],
        },
        {
          type: 'RadioButton',
          aria: 'radio',
          name: 'Monthly',
          rid: rid(12),
          patterns: ['SelectionItem'],
          selected: true,
        },
        {
          type: 'Slider',
          aria: 'slider',
          name: 'Volume',
          rid: rid(13),
          patterns: ['RangeValue'],
          range: { value: 0.4, min: 0, max: 1, step: 0.1 },
        },
        {
          type: 'ComboBox',
          aria: 'combobox',
          name: 'Theme',
          rid: rid(14),
          patterns: ['ExpandCollapse', 'Selection', 'Value'],
          value: 'system',
          expanded: false,
        },
        {
          type: 'Edit',
          aria: 'textbox',
          name: 'Name',
          help: 'Your name',
          rid: rid(15),
          patterns: ['Value'],
          value: '',
          focusable: true,
          focused: true,
          required: true,
        },
        { type: 'Edit', aria: 'textbox', name: 'Code', rid: rid(16), patterns: ['Value'], value: 'A1', readonly: true },
        { type: 'TabItem', aria: 'tab', name: 'About', rid: rid(17), patterns: ['SelectionItem'], selected: false },
        {
          type: 'Group',
          aria: 'generic',
          name: '',
          id: 'list',
          rid: rid(18),
          children: [{ type: 'Text', name: 'Row 1' }],
        },
        { type: 'Group', aria: 'paragraph', name: '', rid: rid(19), offscreen: true },
        { type: 'Pane', name: 'Twice', rid: rid(2) },
      ],
    },
  ],
};

const seen = () => uiaToSemantic(uia, '7');
const page = (): any => seen().root.children[0];
const child = (match: string, role?: string): any => {
  const node = page().children.find(
    (n: any) => (n.name === match || n.testId === match) && (role === undefined || n.role === role),
  );
  if (!node) throw new Error(`no ${match}`);
  return node;
};

describe('the UI Automation tree as an observation', () => {
  test('the window is the root: no role, the client area as viewport, the system title bar left out', () => {
    const { root, viewport, bindings } = seen();
    expect(root.ref).toEqual({ id: ROOT_ID, revision: '7' });
    expect(root.role).toBeUndefined();
    expect(root.name).toBeUndefined();
    expect(root.text).toBeUndefined();
    expect(root.states).toBeUndefined();
    expect(viewport).toEqual({ width: 402, height: 908 });
    expect(root.children).toHaveLength(1);
    expect([...bindings.values()].some((node) => node.path[0] === 0)).toBe(false);
  });

  test('a node keeps its runtime id as its id, and its child indexes as the way back to it', () => {
    const { bindings } = seen();
    const save = child('Save', 'button');
    expect(save.ref).toEqual({ id: '42.9001.4.500.4', revision: '7' });
    expect(bindings.get(save.ref.id)).toEqual({
      id: '42.9001.4.500.4',
      path: [1, 2],
      rid: rid(4),
      parent: '42.9001.4.500.1',
      role: 'button',
      patterns: ['Invoke'],
      rect: { x: 16, y: 174, width: 65, height: 36 },
      disabled: false,
      focused: false,
      focusable: true,
      readonly: false,
    });
    expect(bindings.get(ROOT_ID)).toMatchObject({ path: [], focused: false, patterns: [] });
    expect(bindings.get(child('Volume').ref.id)).toMatchObject({
      role: 'slider',
      range: 0.4,
      patterns: ['RangeValue'],
    });
    expect(bindings.get('42.9001.4.500.1')?.parent).toBe(ROOT_ID);
    // No runtime id: the path stands in. The same runtime id twice: the second says where it is.
    expect(child('list').children[0].ref.id).toBe('path:1.14.0');
    expect(child('Twice').ref.id).toBe('42.9001.4.500.2@1.16');
    expect(bindings.size).toBe(22);
  });

  test('the role is the AriaRole in the contract spelling, else the control type', () => {
    expect(page().role).toBe('main');
    expect(child('Settings').role).toBe('heading');
    expect(child('Settings').level).toBe(1);
    expect(child('Notifications', 'switch').role).toBe('switch');
    expect(child('Remember me').children[0].role).toBe('image');
    expect(child('list').role).toBeUndefined();
    expect(child('list').children[0].role).toBe('text');
    expect(child('Twice').role).toBeUndefined();
  });

  test('text is what a node shows: the text inside it, else its name; a label is not shown text', () => {
    expect(child('Save', 'button')).toMatchObject({ name: 'Save', text: 'Save' });
    expect(child('Pressed 0 times')).toMatchObject({ name: 'Pressed 0 times', text: 'Pressed 0 times' });
    expect(child('list').text).toBe('Row 1');
    for (const [name, role] of [
      ['Notifications', 'switch'],
      ['Remember me', 'checkbox'],
      ['Monthly', 'radio'],
      ['Volume', 'slider'],
      ['Theme', 'combobox'],
      ['Name', 'textbox'],
    ])
      expect(child(name, role).text, name).toBeUndefined();
    expect(page().text).toBe('Settings Pressed 0 times Save Bold Disabled Notifications About Row 1 Twice');
  });

  test('values: a field has one even when empty, a range its number, a select its value', () => {
    expect(child('Name').value).toBe('');
    expect(child('Code').value).toBe('A1');
    expect(child('Volume').value).toBe('0.4');
    expect(child('Volume').attributes).toMatchObject({ min: '0', max: '1', patterns: 'RangeValue' });
    expect(child('Theme').value).toBe('system');
    expect(child('Save', 'button').value).toBeUndefined();
  });

  test('states come from the patterns', () => {
    expect(child('Notifications', 'switch').states).toEqual({ checked: false });
    expect(child('Remember me').states).toEqual({ checked: true });
    expect(child('Monthly').states).toEqual({ checked: true });
    expect(child('Bold').states).toEqual({ pressed: true });
    expect(child('About').states).toEqual({ selected: false });
    expect(child('Theme').states).toEqual({ expanded: false });
    expect(child('Disabled').states).toEqual({ disabled: true });
    expect(child('Name').states).toEqual({ focused: true, readonly: false });
    expect(child('Code').states).toEqual({ readonly: true });
    expect(page().children[15].states).toEqual({ hidden: true });
    expect(child('Save', 'button').states).toBeUndefined();
  });

  test('the test id is the AutomationId; attributes carry what the provider says', () => {
    expect(child('Remember me').testId).toBe('remember');
    expect(child('Pressed 0 times')).toMatchObject({
      testId: 'count',
      attributes: { controlType: 'Group', label: 'Pressed 0 times', identifier: 'count', live: 'polite' },
    });
    expect(child('Name').attributes).toEqual({
      controlType: 'Edit',
      label: 'Name',
      hint: 'Your name',
      required: 'true',
      patterns: 'Value',
    });
  });

  test('an observation cuts names and text; a locate reads them whole', () => {
    const long = 'x'.repeat(OBSERVED_TEXT_LIMIT + 40);
    const tree = { type: 'Document', children: [{ type: 'Group', aria: 'paragraph', name: long, rid: [1] }] };
    const cut: any = uiaToSemantic(tree).root.children[0];
    expect(cut.name).toHaveLength(OBSERVED_NAME_LIMIT);
    expect(cut.text).toHaveLength(OBSERVED_TEXT_LIMIT);
    const whole: any = uiaToSemantic(tree, '1', {}).root.children[0];
    expect(whole.name).toBe(long);
    expect(whole.text).toBe(long);
  });

  test('locators resolve over it', () => {
    const { root } = uiaToSemantic(uia, '1', {});
    const exact = (value: string) => ({ kind: 'string', value, exact: true });
    const ids = (query: object) =>
      resolveExpression({ kind: 'query', query } as any, [root], { textQuery: 'text' }).map((n) => n.ref.id);
    expect(ids({ kind: 'role', value: exact('button'), name: exact('Save') })).toEqual(['42.9001.4.500.4']);
    expect(ids({ kind: 'role', value: exact('switch'), name: exact('Notifications') })).toEqual(['42.9001.4.500.9']);
    expect(ids({ kind: 'testId', value: exact('remember') })).toEqual(['42.9001.4.500.10']);
    expect(ids({ kind: 'text', value: exact('Pressed 0 times') })).toEqual(['42.9001.4.500.3']);
    // The label beside a switch is the text; the switch it names is not.
    expect(ids({ kind: 'text', value: exact('Notifications') })).toEqual(['42.9001.4.500.8']);
    // The window's own Close button is not the app's.
    expect(ids({ kind: 'role', value: exact('button'), name: exact('Close') })).toEqual([]);
  });
});

describe('options', () => {
  test('exe is required; the rest has defaults', () => {
    expect(checkOptions({ exe: 'a.exe' })).toEqual({ exe: 'a.exe', args: [], env: {}, launchTimeoutMs: 30000 });
    expect(checkOptions({ exe: 'a.exe', probe: 'p.exe', args: ['--x'], env: { A: '1' }, launchTimeoutMs: 5 })).toEqual({
      exe: 'a.exe',
      probe: 'p.exe',
      args: ['--x'],
      env: { A: '1' },
      launchTimeoutMs: 5,
    });
    for (const options of [undefined, null, 'a.exe', [], {}, { exe: '' }, { exe: 1 }])
      expect(() => checkOptions(options as any), JSON.stringify(options)).toThrow(TypeError);
  });

  test('a wrong or unknown option fails closed, at the target as at the server', () => {
    expect(() => checkOptions({ exe: 'a.exe', probe: '' })).toThrow(/probe must be/);
    expect(() => checkOptions({ exe: 'a.exe', args: '--x' } as any)).toThrow(/args must be a list of strings/);
    expect(() => checkOptions({ exe: 'a.exe', args: ['--width', 402] } as any)).toThrow(/args must be/);
    expect(() => checkOptions({ exe: 'a.exe', env: { A: 1 } } as any)).toThrow(/env must be/);
    expect(() => checkOptions({ exe: 'a.exe', launchTimeoutMs: 0 })).toThrow(/launchTimeoutMs must be/);
    // Options of the engine this one replaced.
    for (const dead of ['tree', 'input', 'launch', 'ready', 'driven', 'platform', 'tapOffset'])
      expect(() => checkOptions({ exe: 'a.exe', [dead]: 'x' } as any), dead).toThrow(
        new RegExp(`unknown option ${dead}`),
      );
    expect(() => bakeWindowsHost({ exe: 'a.exe', tree: 'uia' } as any)).toThrow(/unknown option tree/);
    expect(() => windowsEngine({ exe: 'a.exe', input: 'post' } as any)).toThrow(/unknown option input/);
  });

  test('a launch runs the exe with the arguments as given, the probe from next to it', () => {
    const root = resolve('/project');
    const plan = launchPlan(
      { exe: '.out/app.exe', args: ['--args-file', 'launch.json', '--width', '402'], env: { B: 'option', C: 'c' } },
      root,
      { A: 'worker', B: 'worker', GONE: undefined },
    );
    expect(plan).toEqual({
      exe: resolve(root, '.out/app.exe'),
      probe: resolve(root, '.out/bakenative-win-probe.exe'),
      args: ['--args-file', 'launch.json', '--width', '402'],
      env: { A: 'worker', B: 'option', C: 'c' },
      launchTimeoutMs: 30000,
    });
    const absolute = resolve('/elsewhere/app.exe');
    expect(launchPlan({ exe: absolute, probe: 'tools/probe.exe' }, root)).toMatchObject({
      exe: absolute,
      probe: resolve(root, 'tools/probe.exe'),
      env: {},
    });
  });

  test("the options are copied: a later change to the caller's list does not reach a launch", () => {
    const args = ['--a'];
    const checked = checkOptions({ exe: 'a.exe', args });
    args.push('--b');
    expect(checked.args).toEqual(['--a']);
  });
});

describe('keys and typed text', () => {
  test('a named key is its virtual key, a character the key that types it', () => {
    expect(keyMessage('Enter')).toEqual({ vk: 0x0d });
    expect(keyMessage('Escape')).toEqual({ vk: 0x1b });
    expect(keyMessage('Tab')).toEqual({ vk: 0x09 });
    expect(keyMessage('Backspace')).toEqual({ vk: 0x08 });
    expect(keyMessage('Delete')).toEqual({ vk: 0x2e });
    expect(keyMessage('Space')).toEqual({ vk: 0x20 });
    expect(keyMessage('ArrowLeft')).toEqual({ vk: 0x25 });
    expect(keyMessage('ArrowUp')).toEqual({ vk: 0x26 });
    expect(keyMessage('ArrowRight')).toEqual({ vk: 0x27 });
    expect(keyMessage('ArrowDown')).toEqual({ vk: 0x28 });
    expect(keyMessage('Home')).toEqual({ vk: 0x24 });
    expect(keyMessage('End')).toEqual({ vk: 0x23 });
    expect(keyMessage('PageUp')).toEqual({ vk: 0x21 });
    expect(keyMessage('PageDown')).toEqual({ vk: 0x22 });
    expect(keyMessage('F1')).toEqual({ vk: 0x70 });
    expect(keyMessage('F12')).toEqual({ vk: 0x7b });
    expect(keyMessage('r')).toEqual({ char: 'r' });
    expect(keyMessage('R')).toEqual({ char: 'R' });
    expect(keyMessage('/')).toEqual({ char: '/' });
    expect(keyMessage('é')).toEqual({ char: 'é' });
  });

  test('modifiers are held with the key; ControlOrMeta is Control', () => {
    expect(keyMessage('Shift+Tab')).toEqual({ vk: 0x09, modifiers: ['Shift'] });
    expect(keyMessage('Control+a')).toEqual({ char: 'a', modifiers: ['Control'] });
    expect(keyMessage('ControlOrMeta+Shift+z')).toEqual({ char: 'z', modifiers: ['Control', 'Shift'] });
    expect(keyMessage('Alt+ArrowLeft')).toEqual({ vk: 0x25, modifiers: ['Alt'] });
  });

  test('the Windows key and a key the grammar does not have are refused', () => {
    expect(() => keyMessage('Meta+x')).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_CAPABILITY' }));
    expect(() => keyMessage('Nope+x')).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_CAPABILITY' }));
    expect(() => keyMessage('')).toThrow(/no key ""/);
    expect(() => keyMessage(undefined as any)).toThrow(/no key/);
  });

  test('typed text is runs of characters with Enter and Tab as keys', () => {
    expect(typedParts('Ada')).toEqual([{ text: 'Ada' }]);
    expect(typedParts('')).toEqual([]);
    expect(typedParts('one\ntwo\r\nthree\rfour')).toEqual([
      { text: 'one' },
      { key: 'Enter' },
      { text: 'two' },
      { key: 'Enter' },
      { text: 'three' },
      { key: 'Enter' },
      { text: 'four' },
    ]);
    expect(typedParts('a\tb\n\n')).toEqual([
      { text: 'a' },
      { key: 'Tab' },
      { text: 'b' },
      { key: 'Enter' },
      { key: 'Enter' },
    ]);
    expect(typedParts('한글 😀')).toEqual([{ text: '한글 😀' }]);
  });
});

describe('the wheel', () => {
  test("a notch (120) scrolls the system's lines of 24 DIPs each", () => {
    expect(wheelUnits(72)).toBe(120);
    expect(wheelUnits(-72)).toBe(-120);
    expect(wheelUnits(144, 3)).toBe(240);
    expect(wheelUnits(24, 1)).toBe(120);
    expect(wheelUnits(120, 5)).toBe(120);
    expect(wheelUnits(0)).toBe(0);
  });

  test('a distance always turns the wheel, and an unusable setting counts as three lines', () => {
    expect(wheelUnits(0.1)).toBe(1);
    expect(wheelUnits(-0.1)).toBe(-1);
    // "One screen at a time" (WHEEL_PAGESCROLL) and zero are not line counts.
    expect(wheelUnits(72, 0xffffffff)).toBe(120);
    expect(wheelUnits(72, 0)).toBe(120);
  });

  test('a swipe scrolls toward its direction by a share of the box: down shows what is below', () => {
    const box = { width: 400, height: 800 };
    expect(swipeScroll('down', undefined, box)).toEqual({ x: 0, y: 400 });
    expect(swipeScroll('up', undefined, box)).toEqual({ x: 0, y: -400 });
    expect(swipeScroll('right', undefined, box)).toEqual({ x: 200, y: 0 });
    expect(swipeScroll('left', undefined, box)).toEqual({ x: -200, y: 0 });
    expect(swipeScroll('down', 'none', box)).toEqual({ x: 0, y: 400 });
    expect(swipeScroll('down', 'slow', box)).toEqual({ x: 0, y: 600 });
    expect(swipeScroll('down', 'fast', box)).toEqual({ x: 0, y: 1200 });
    expect(() => swipeScroll('diagonal', undefined, box)).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_CAPABILITY' }),
    );
  });

  test('scrolling into view: how far, and where over the container the wheel turns', () => {
    const frame = { x: 16, y: 90, width: 370, height: 230 };
    const below = { x: 71, y: 962, width: 300, height: 20 };
    expect(scrollToward(frame, below)).toEqual({ x: 20, y: 767 });
    expect(scrollToward(frame, { x: 16, y: 90, width: 370, height: 230 })).toEqual({ x: 0, y: 0 });
    expect(scrollToward(frame, { x: -200, y: 100, width: 100, height: 20 })).toEqual({ x: -351, y: -95 });
    // Over the container's edge nearest the node, 12 DIPs inside it.
    expect(nearestPoint(frame, below)).toEqual({ x: 221, y: 308 });
    expect(nearestPoint(frame, { x: -200, y: 100, width: 100, height: 20 })).toEqual({ x: 28, y: 110 });
    // A container thinner than the inset takes the wheel on its middle line.
    expect(nearestPoint({ x: 0, y: 0, width: 400, height: 10 }, below)).toEqual({ x: 221, y: 5 });
  });
});

describe('the manifest', () => {
  const manifest = describeEngine(bakeWindowsHost({ exe: 'a.exe' }));

  test('one worker on the windows platform', () => {
    expect(manifest).toMatchObject({ name: 'bake-windows-engine', platform: 'windows', workers: 1 });
  });

  test('it launches by restart only, reads, acts, types and captures', () => {
    expect([...manifest.methods].sort()).toEqual(
      [
        'artifacts/screenshot',
        'engine/locate',
        'engine/observe',
        'engine/perform',
        'engine/performAt',
        'keyboard/press',
        'keyboard/type',
        'lifecycle/dispose',
        'lifecycle/doctor',
        'lifecycle/endAttempt',
        'lifecycle/init',
        'lifecycle/startAttempt',
        'session/restart',
      ].sort(),
    );
  });

  test('it declares the actions the host takes, and no long press', () => {
    expect(manifest.actions).toEqual([
      'tap',
      'doubleTap',
      'secondaryTap',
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
    ]);
    expect(manifest.pointerActions).toEqual([
      'tap',
      'doubleTap',
      'secondaryTap',
      'hover',
      'dragTo',
      'swipe',
      'swipeTo',
    ]);
  });

  test('the target declares the manifest of the engine its server serves', () => {
    const handle = windowsEngine({ exe: 'a.exe' });
    expect(describeEngine(handle as any)).toEqual(manifest);
  });
});
