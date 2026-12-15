// pnpm exec vitest run packages/testing/src/windows/tree.test.ts
import { describe, expect, test } from 'vitest';
import { OBSERVED_NAME_LIMIT, OBSERVED_TEXT_LIMIT, resolveExpression } from '@e2e-dev/core/engine';
import { ROOT_ID, uiaToSemantic } from './tree.ts';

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
      landmark: 80002,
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

const seen = () => uiaToSemantic(uia, { revision: '7' });
const page = (): any => seen().root.children[0];
const child = (match: string, role?: string): any => {
  const node = page().children.find(
    (n: any) => (n.name === match || n.testId === match) && (role === undefined || n.role === role),
  );
  if (!node) throw new Error(`no ${match}`);
  return node;
};

describe('the UI Automation tree as an observation', () => {
  test('the window is the root: no role, its box as viewport, the system title bar left out', () => {
    const { root, viewport, frame, bindings } = seen();
    expect(root.ref).toEqual({ id: ROOT_ID, revision: '7' });
    expect(root.role).toBeUndefined();
    expect(root.name).toBeUndefined();
    expect(root.text).toBeUndefined();
    expect(root.states).toBeUndefined();
    expect(viewport).toEqual({ width: 402, height: 908 });
    expect(frame).toEqual({ x: 0, y: 0, width: 402, height: 908 });
    expect(root.rect).toEqual({ x: 0, y: 0, width: 402, height: 908 });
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
    // The AriaRole as the provider spells it, beside the role in the contract's spelling; the
    // landmark type by its UI Automation id.
    expect(child('Remember me').children[0]).toMatchObject({ role: 'image', attributes: { ariaRole: 'img' } });
    expect(child('list').attributes).toMatchObject({ ariaRole: 'generic' });
    expect(child('Twice').attributes).toEqual({ controlType: 'Pane', label: 'Twice' });
    expect(page().attributes).toEqual({ controlType: 'Group', ariaRole: 'main', landmark: '80002' });
    expect(child('Name').attributes).toEqual({
      controlType: 'Edit',
      ariaRole: 'textbox',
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
    const whole: any = uiaToSemantic(tree, { revision: '1', whole: true }).root.children[0];
    expect(whole.name).toBe(long);
    expect(whole.text).toBe(long);
  });

  test('locators resolve over it', () => {
    const { root } = uiaToSemantic(uia, { revision: '1', whole: true });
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

describe('the viewport', () => {
  const client = { width: 402, height: 908 };
  const save = (seen: any) => seen.root.children[0].children.find((n: any) => n.name === 'Save');

  test("a root that covers the client area: boxes are the client area's", () => {
    const whole = uiaToSemantic(uia, { client });
    expect(whole.frame).toEqual({ x: 0, y: 0, width: 402, height: 908 });
    expect(whole.viewport).toEqual(client);
    expect(whole.root.children[0].rect).toEqual({ x: 0, y: 34, width: 402, height: 1692 });
    expect(save(whole).rect).toEqual({ x: 16, y: 174, width: 65, height: 36 });
  });

  test("a root that is the app's content area: the viewport is that area and every box is measured in it", () => {
    const content = uiaToSemantic({ ...uia, rect: { x: 0, y: 34, width: 402, height: 874 } }, { client });
    expect(content.frame).toEqual({ x: 0, y: 34, width: 402, height: 874 });
    expect(content.viewport).toEqual({ width: 402, height: 874 });
    expect(content.root.rect).toEqual({ x: 0, y: 0, width: 402, height: 874 });
    // The page starts at the top of the viewport, and a node is as far below it as on the page.
    expect(content.root.children[0].rect).toEqual({ x: 0, y: 0, width: 402, height: 1692 });
    expect(save(content).rect).toEqual({ x: 16, y: 140, width: 65, height: 36 });
    // What an action aims at is the same box the observation shows.
    expect(content.bindings.get(save(content).ref.id)?.rect).toEqual(save(content).rect);
    expect(content.bindings.get(ROOT_ID)?.rect).toEqual({ x: 0, y: 0, width: 402, height: 874 });
  });

  test('a root that reports the window with its frame is cut to the client area', () => {
    const framed = uiaToSemantic({ ...uia, rect: { x: -8, y: -31, width: 418, height: 947 } }, { client });
    expect(framed.frame).toEqual({ x: 0, y: 0, width: 402, height: 908 });
    expect(save(framed).rect).toEqual({ x: 16, y: 174, width: 65, height: 36 });
  });

  test('a root with no box takes the client area; with neither there is no viewport and boxes stay', () => {
    const { rect: _rect, ...boxless } = uia;
    expect(uiaToSemantic(boxless, { client }).viewport).toEqual(client);
    const unknown = uiaToSemantic(boxless);
    expect(unknown.viewport).toBeUndefined();
    expect(unknown.frame).toBeUndefined();
    expect(unknown.root.rect).toBeUndefined();
    expect(save(unknown).rect).toEqual({ x: 16, y: 174, width: 65, height: 36 });
  });
});
