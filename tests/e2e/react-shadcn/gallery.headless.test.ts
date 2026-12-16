// The shadcn CLI's components (unmodified files on the Radix packages, which @bake-native/react
// stands in for on native targets) on the headless desktop host, through the host's own pointer
// and keyboard input:
// - Dialog: Radix Presence mounts it (no animationstart / animationcancel: native cores deliver
//   animationend only), modal and named by its title with the focus inside; Escape and a press on
//   the overlay close it, the exit animation keeps it mounted until it ends, and the focus returns
//   to the trigger.
// - Popover: Popper content in the top layer; Escape and a press outside dismiss it.
// - Tooltip: opens on keyboard focus as a role=tooltip; Escape dismisses it.
// - Tabs: a press on a tab selects it and shows its panel; the tabs build and render on the first
//   screen (the parity5 variant react-shadcn-tabs: no onMouseDown reaches a host).
// - DropdownMenu: a press opens it, an item selects and closes it, Escape closes it and returns
//   the focus to its trigger. Menubar: a menu and its submenu open; Escape closes them.
//   (ContextMenu opens for a secondary button or a held touch, which this host's script does not
//   send: radix.test.ts covers it.)
// - NavigationMenu (viewport={false}, the demo): a press on a trigger opens its content of links,
//   a press on a link closes it, Escape closes it and returns the focus to the trigger.
// - Accordion: the item open at mount shows without animating in; a press opens another item and
//   closes the open one after its exit animation; Home and the arrow keys move the focus through
//   the triggers in order. Closed items are `hidden` (display: none), out of the tree.
// - Collapsible: a press on its trigger shows the other rows and a second press hides them.
// - Slider: the thumbs are sliders with the published values and labels; a press on a thumb
//   focuses it and an arrow key steps it; a press on the track moves the thumb there.
// - Scroll Area: a wheel over it scrolls its viewport (the content's boxes move with it); the
//   pointer entering it shows the scrollbar (type "hover"), whose track a press jumps to, and the
//   scrollbar hides once the pointer has left (scrollHideDelay).
// Run: pnpm exec vitest run tests/e2e/react-shadcn/gallery.headless.test.ts (macOS / Windows;
// the check's signal-engine stage runs it after building bake_gpui_check).
import assert from 'node:assert/strict';
import { beforeAll, describe, test } from 'vitest';
import { makeVariant } from '../parity5/variants.ts';
import {
  type Node,
  type Step,
  buildExample,
  click,
  desktopTarget,
  find,
  findAll,
  focusedNames,
  get,
  hostBinary,
  key,
  run,
  wait,
  waitText,
} from './headless-host.ts';

let bin = '';
let dist = '';
let index: Node;
const START: Step[] = [wait(200), waitText('Edit summary')];

/** The steps that open the gallery page of the component titled `title`. */
const openPage = (title: string, ready: string): Step[] => [...START, click(get(index, 'button', title)), waitText(ready)];
const dialogs = (tree: Node) => find(tree, (n) => n.role === 'dialog');

// Every test starts its own hosts, which mostly wait on the scripts' real-time steps: they run
// concurrently (vitest's maxConcurrency at a time).
describe.skipIf(!desktopTarget)('shadcn components on the headless desktop host', { concurrent: true }, () => {
  beforeAll(async () => {
    bin = hostBinary();
    dist = await buildExample();
    index = await run(bin, dist, START);
  }, 1_200_000);

  test('Dialog opens modal with the focus inside; Escape closes it after its exit animation', async () => {
    const trigger = get(index, 'button', 'Edit summary');
    const opened = [...START, click(trigger), waitText('Pause weekly summary?'), wait(300)];
    const open = await run(bin, dist, opened);
    const dialog = dialogs(open);
    assert.ok(dialog, 'the dialog is open');
    assert.equal(dialog.name, 'Pause weekly summary?');
    assert.equal(dialog.modal, true);
    assert.ok(
      focusedNames(dialog).length > 0,
      `the focus is inside the dialog (focused: ${focusedNames(open).join(', ')})`,
    );

    const closing = await run(bin, dist, [...opened, key('Escape')]);
    assert.ok(dialogs(closing), 'the dialog stays mounted while its exit animation runs (Presence)');

    const closed = await run(bin, dist, [...opened, key('Escape'), wait(800)]);
    assert.equal(dialogs(closed), undefined, 'the dialog unmounts when its exit animation ends');
    assert.equal(get(closed, 'button', 'Edit summary').focused, true, 'the focus returns to the trigger');
  });

  test('Dialog closes on a press on its overlay', async () => {
    const opened = [...START, click(get(index, 'button', 'Edit summary')), waitText('Pause weekly summary?'), wait(300)];
    const closed = await run(bin, dist, [...opened, { op: 'click', x: 8, y: 8 }, wait(800)]);
    assert.equal(dialogs(closed), undefined);
  });

  test('Popover opens in the top layer and dismisses on Escape and on a press outside', async () => {
    const page = openPage('Popover', 'Open popover');
    const trigger = get(await run(bin, dist, page), 'button', 'Open popover');
    const opened = [...page, click(trigger), waitText('Set the dimensions for the layer.'), wait(300)];
    const open = await run(bin, dist, opened);
    assert.equal(get(open, 'button', 'Open popover').expanded, true);
    assert.ok(find(open, (n) => n.name === 'Dimensions'), 'the popover content is shown');

    const escaped = await run(bin, dist, [...opened, key('Escape'), wait(800)]);
    assert.equal(find(escaped, (n) => n.name === 'Dimensions'), undefined, 'Escape dismisses the popover');
    assert.equal(get(escaped, 'button', 'Open popover').expanded, false);

    const outside = await run(bin, dist, [...opened, { op: 'click', x: 400, y: 2900 }, wait(800)]);
    assert.equal(find(outside, (n) => n.name === 'Dimensions'), undefined, 'a press outside dismisses the popover');
  });

  test('Tooltip opens on keyboard focus as a role=tooltip and dismisses on Escape', async () => {
    const page = openPage('Tooltip', 'Hover or focus');
    const focused = [...page, key('Tab'), key('Tab'), wait(900)];
    const open = await run(bin, dist, focused);
    assert.equal(get(open, 'button', 'Hover or focus').focused, true);
    const [x, y, width] = get(open, 'button', 'Hover or focus').rect;
    const [left, top, w, h] = get(open, 'tooltip', 'Add to library').rect;
    // Allow subpixel DPR=2 LayoutUnit rounding (1/128 px width -> 1/256 px center delta).
    assert.ok(
      Math.abs(left + w / 2 - (x + width / 2)) <= 0.02,
      `tooltip center (${left + w / 2}) should align with trigger center (${x + width / 2})`,
    );
    assert.equal(top + h, y - 10, 'the tooltip arrow bridges the gap above the trigger');

    const dismissed = await run(bin, dist, [...focused, key('Escape'), wait(800)]);
    assert.equal(find(dismissed, (n) => n.role === 'tooltip'), undefined, 'Escape dismisses the tooltip');
  });

  test('Tabs: a press on a tab selects it and shows its panel', async () => {
    const page = openPage('Tabs', 'Make changes to your account here.');
    const before = await run(bin, dist, page);
    assert.equal(get(before, 'tab', 'Account').states?.selected ?? get(before, 'tab', 'Account').selected, true);
    const pressed = await run(bin, dist, [...page, click(get(before, 'tab', 'Password')), waitText('Change your password here.')]);
    assert.equal(get(pressed, 'tab', 'Password').states?.selected ?? get(pressed, 'tab', 'Password').selected, true);
    assert.equal(find(pressed, (n) => n.name === 'Make changes to your account here.'), undefined, 'the other panel is gone');
  });

  test('Tabs build and render on the first screen (parity5 react-shadcn-tabs)', async () => {
    const variant = await buildExample(makeVariant('react-shadcn-tabs'));
    const tree = await run(bin, variant, [wait(200), waitText('Make changes to your account here.')]);
    assert.ok(get(tree, 'tab', 'Account'));
    assert.ok(get(tree, 'tab', 'Password'));
  }, 600_000);

  test('DropdownMenu opens on a press, selects an item and closes; Escape closes it and returns the focus', async () => {
    const page = openPage('Dropdown Menu', 'Open menu');
    const trigger = get(await run(bin, dist, page), 'button', 'Open menu');
    const opened = [...page, click(trigger), waitText('My Account'), wait(300)];
    const open = await run(bin, dist, opened);
    assert.ok(find(open, (n) => n.role === 'menu'), 'the menu is open');
    assert.equal(get(open, 'button', 'Open menu').expanded, true);
    const billing = find(open, (n) => n.role === 'menuitem' && (n.name ?? '').startsWith('Billing'));
    assert.ok(billing, 'the Billing item');

    const selected = await run(bin, dist, [...opened, click(billing), waitText('Last: Billing'), wait(800)]);
    assert.equal(find(selected, (n) => n.role === 'menu'), undefined, 'selecting an item closes the menu');

    const escaped = await run(bin, dist, [...opened, key('Escape'), wait(800)]);
    assert.equal(find(escaped, (n) => n.role === 'menu'), undefined, 'Escape closes the menu');
    assert.equal(get(escaped, 'button', 'Open menu').focused, true, 'the focus returns to the trigger');
  });

  test('Menubar opens a menu and its submenu; Escape closes them', async () => {
    const page = openPage('Menubar', 'File');
    const file = find(await run(bin, dist, page), (n) => n.role === 'menuitem' && n.name === 'File');
    assert.ok(file, 'the File trigger');
    const opened = [...page, click(file), waitText('New Window'), wait(300)];
    const open = await run(bin, dist, opened);
    const share = find(open, (n) => n.role === 'menuitem' && n.name === 'Share');
    assert.ok(share, 'the Share submenu trigger');
    const sub = await run(bin, dist, [...opened, click(share), waitText('Email link'), wait(300)]);
    assert.ok(find(sub, (n) => n.name === 'Email link'));
    const closed = await run(bin, dist, [...opened, click(share), waitText('Email link'), key('Escape'), wait(800)]);
    assert.equal(find(closed, (n) => n.role === 'menu'), undefined, 'Escape closes the menus');
  });

  test('Select opens on a press, picks an item and names it; Escape closes it and returns the focus', async () => {
    const page = openPage('Select', 'Nothing picked');
    const trigger = get(await run(bin, dist, page), 'combobox', 'Fruit');
    const opened = [...page, click(trigger), wait(400)];
    const open = await run(bin, dist, opened);
    assert.equal(get(open, 'combobox', 'Fruit').expanded, true);
    const listbox = find(open, (n) => n.role === 'listbox');
    assert.ok(listbox && listbox.rect[3] > 100, 'the list is laid out with its items (not collapsed to the trigger height)');
    assert.equal(findAll(open, (n) => n.role === 'option').length, 5, 'only the open list is in the tree');
    const banana = get(open, 'option', 'Banana');

    const picked = await run(bin, dist, [...opened, click(banana), waitText('Picked banana'), wait(600)]);
    assert.equal(find(picked, (n) => n.role === 'listbox'), undefined, 'picking closes the list');
    assert.ok(find(picked, (n) => n.role === 'text' && n.name === 'Banana'), 'the trigger names the picked item');
    assert.equal(findAll(picked, (n) => n.role === 'option').length, 0, 'the closed list is not shown');

    const escaped = await run(bin, dist, [...opened, key('Escape'), wait(600)]);
    assert.equal(find(escaped, (n) => n.role === 'listbox'), undefined, 'Escape closes the list');
    assert.equal(get(escaped, 'combobox', 'Fruit').focused, true, 'the focus returns to the trigger');
  });

  test('NavigationMenu opens on a press; a link closes it; Escape closes it and returns the focus', async () => {
    const page = openPage('Navigation Menu', 'Getting started');
    const trigger = get(await run(bin, dist, page), 'button', 'Getting started');
    const opened = [...page, click(trigger), waitText('Introduction'), wait(400)];
    const open = await run(bin, dist, opened);
    assert.equal(get(open, 'button', 'Getting started').expanded, true);
    const intro = find(open, (n) => n.role === 'button' && (n.name ?? '').startsWith('Introduction'));
    assert.ok(intro && intro.rect[2] > 0 && intro.rect[3] > 0, 'the content is laid out with its links');

    const linked = await run(bin, dist, [...opened, click(intro), wait(600)]);
    assert.equal(get(linked, 'button', 'Getting started').expanded, false, 'a link closes the menu');
    assert.equal(find(linked, (n) => (n.name ?? '').startsWith('Introduction')), undefined);

    // ArrowDown moves the focus into the content; Escape from there closes it.
    const keyed = await run(bin, dist, [...opened, key('ArrowDown'), wait(100), key('Escape'), wait(600)]);
    assert.equal(find(keyed, (n) => (n.name ?? '').startsWith('Introduction')), undefined, 'Escape closes the menu');
    assert.equal(get(keyed, 'button', 'Getting started').focused, true, 'the focus returns to the trigger');
  });

  // A press outside an open layer reaches the document's pointerdown listener (DismissableLayer),
  // wherever it lands: on the page's text or its empty space. A press inside does not close it.
  test('NavigationMenu closes on a press outside it, on text or empty space; a press inside keeps it', async () => {
    const page = openPage('Navigation Menu', 'Getting started');
    const before = await run(bin, dist, page);
    const trigger = get(before, 'button', 'Getting started');
    const opened = [...page, click(trigger), waitText('Introduction'), wait(400)];
    const open = await run(bin, dist, opened);
    const shown = (tree: Node) => !!find(tree, (n) => (n.name ?? '').startsWith('Introduction'));
    assert.equal(shown(open), true);

    const empty = await run(bin, dist, [...opened, { op: 'click', x: 8, y: 2900 }, wait(600)]);
    assert.equal(get(empty, 'button', 'Getting started').expanded, false, 'a press on empty space closes the menu');
    assert.equal(shown(empty), false);

    const text = get(open, 'heading', 'Navigation Menu');
    assert.ok(text.rect[1] + text.rect[3] <= trigger.rect[1], 'the page heading sits above the menu');
    const onText = await run(bin, dist, [...opened, click(text), wait(600)]);
    assert.equal(shown(onText), false, `a press on text (${text.name}) closes the menu`);

    // Between two of its links (the content's own box, not a link, which would close it).
    const link = (name: string) => find(open, (n) => n.role === 'button' && (n.name ?? '').startsWith(name));
    const intro = link('Introduction');
    const install = link('Installation');
    assert.ok(intro && install, 'the content links');
    const gap = { op: 'click', x: intro.rect[0] + intro.rect[2] / 2, y: (intro.rect[1] + intro.rect[3] + install.rect[1]) / 2 };
    assert.ok(install.rect[1] > intro.rect[1] + intro.rect[3], 'a gap between the links');
    const inside = await run(bin, dist, [...opened, gap, wait(600)]);
    assert.equal(shown(inside), true, 'a press inside the content keeps it open');
  });

  test('DropdownMenu and Popover close on a press outside them', async () => {
    const menuPage = openPage('Dropdown Menu', 'Open menu');
    const menuOpened = [...menuPage, click(get(await run(bin, dist, menuPage), 'button', 'Open menu')), waitText('My Account'), wait(300)];
    const menu = await run(bin, dist, [...menuOpened, { op: 'click', x: 8, y: 2900 }, wait(800)]);
    assert.equal(find(menu, (n) => n.role === 'menu'), undefined, 'a press outside closes the menu');
    assert.equal(get(menu, 'button', 'Open menu').expanded, false);

    const popPage = openPage('Popover', 'Open popover');
    const popOpened = [...popPage, click(get(await run(bin, dist, popPage), 'button', 'Open popover')), waitText('Set the dimensions for the layer.'), wait(300)];
    const pop = await run(bin, dist, [...popOpened, { op: 'click', x: 8, y: 2900 }, wait(800)]);
    assert.equal(find(pop, (n) => n.name === 'Dimensions'), undefined, 'a press outside closes the popover');
    assert.equal(get(pop, 'button', 'Open popover').expanded, false);
  });
  test('Accordion: the open item shows at once; a press opens another and closes it after its exit animation', async () => {
    const page = openPage('Accordion', 'What are your shipping options?');
    const before = await run(bin, dist, page);
    const regions = (tree: Node) =>
      findAll(tree, (n) => n.role === 'region' && n.name !== 'Accordion' && n.name !== 'Notifications alt+T');
    assert.deepEqual(
      regions(before).map((n) => [n.name, n.rect[3]]),
      [['What are your shipping options?', 50]],
      'only the open item is in the tree, at its full height (no animation on mount, closed items hidden)',
    );
    assert.equal(get(before, 'button', 'What are your shipping options?').expanded, true);
    const returns = get(before, 'button', 'What is your return policy?');
    const pressed = [...page, click(returns)];

    const mid = await run(bin, dist, [...pressed, wait(60)]);
    const midHeights = Object.fromEntries(regions(mid).map((n) => [n.name, n.rect[3]]));
    assert.equal(get(mid, 'button', 'What is your return policy?').expanded, true);
    assert.equal(get(mid, 'button', 'What are your shipping options?').expanded, false);
    assert.ok(midHeights['What are your shipping options?'] > 0, 'the closed item stays while it animates out');
    assert.ok(midHeights['What is your return policy?'] < 50, 'the opened item animates in');

    const done = await run(bin, dist, [...pressed, wait(600)]);
    assert.deepEqual(
      regions(done).map((n) => [n.name, n.rect[3]]),
      [['What is your return policy?', 50]],
    );
    assert.ok(find(done, (n) => (n.name ?? '').startsWith('Returns are accepted within 30 days')));
  });

  test('Accordion: Home and the arrow keys move the focus through the triggers in order', async () => {
    const page = openPage('Accordion', 'What are your shipping options?');
    const returns = get(await run(bin, dist, page), 'button', 'What is your return policy?');
    const pressed = [...page, click(returns), wait(400)];
    const home = await run(bin, dist, [...pressed, key('Home'), wait(50)]);
    assert.deepEqual(focusedNames(home), ['button:What are your shipping options?']);
    const up = await run(bin, dist, [...pressed, key('Home'), key('ArrowUp'), wait(50)]);
    assert.deepEqual(focusedNames(up), ['button:How can I contact customer support?'], 'ArrowUp wraps to the last');
    const down = await run(bin, dist, [...pressed, key('ArrowDown'), wait(50)]);
    assert.deepEqual(focusedNames(down), ['button:How can I contact customer support?']);
  });

  test('Collapsible: a press shows the other repositories and a second press hides them', async () => {
    const page = openPage('Collapsible', '@radix-ui/primitives');
    const toggle = get(await run(bin, dist, page), 'button', 'Toggle repositories');
    const shown = (tree: Node) => !!find(tree, (n) => n.name === '@radix-ui/colors');
    const open = await run(bin, dist, [...page, click(toggle), wait(100)]);
    assert.equal(get(open, 'button', 'Toggle repositories').expanded, true);
    assert.equal(shown(open), true);
    const closed = await run(bin, dist, [...page, click(toggle), wait(100), click(toggle), wait(400)]);
    assert.equal(get(closed, 'button', 'Toggle repositories').expanded, false);
    assert.equal(shown(closed), false);
  });
  test('Slider: an arrow key steps the pressed thumb; a press on the track moves the thumb there', async () => {
    const page = openPage('Slider', 'Volume 50 · Range 25–75');
    const before = await run(bin, dist, page);
    const sliders = (tree: Node) => findAll(tree, (n) => n.role === 'slider');
    assert.deepEqual(
      sliders(before).map((n) => [n.name ?? '', (n as Node & { range?: { now: number } }).range?.now]),
      [['', 50], ['Minimum', 25], ['Maximum', 75]],
    );
    const [volume, , maximum] = sliders(before);
    const keyed = await run(bin, dist, [...page, click(maximum), wait(50), key('ArrowLeft'), waitText('Volume 50 · Range 25–70')]);
    assert.deepEqual(focusedNames(keyed), ['slider:Maximum']);
    // The volume slider's track spans the page's column; its thumb starts at the middle.
    const track = { op: 'click', x: volume.rect[0] + volume.rect[2] / 2 + 100, y: volume.rect[1] + volume.rect[3] / 2 };
    const pressed = await run(bin, dist, [...page, track, wait(100)]);
    const moved = (sliders(pressed)[0] as Node & { range?: { now: number } }).range?.now ?? 0;
    assert.ok(moved > 70 && moved < 85, `the thumb moved toward the press (${moved})`);
    assert.ok(sliders(pressed)[0].rect[0] > volume.rect[0] + 80, 'and is drawn there');
  });
  test('Scroll Area: the wheel scrolls it; the scrollbar shows while the pointer is over it', async () => {
    const page = openPage('Scroll Area', 'v1.2.0-beta.50');
    const before = await run(bin, dist, page);
    const rowY = (tree: Node, name: string) => get(tree, 'text', name).rect[1];
    // The area is the heading's box less the content's 16px padding and the area's 1px border.
    const tags = get(before, 'heading', 'Tags');
    const area = { x: tags.rect[0] - 17, y: tags.rect[1] - 17, w: 192, h: 288 };
    const inside = { x: area.x + 60, y: area.y + 150 };
    const y45 = rowY(before, 'v1.2.0-beta.45');

    const wheeled = await run(bin, dist, [...page, { op: 'scroll', ...inside, dx: 0, dy: 100 }, wait(50)]);
    assert.equal(rowY(wheeled, 'v1.2.0-beta.45'), y45 - 100, 'the viewport scrolls by the wheel');

    // The scrollbar's track runs down the area's right edge (10px wide, inside the 1px border).
    const track = { op: 'click', x: area.x + area.w - 6, y: area.y + area.h - 20 };
    const unhovered = await run(bin, dist, [...page, track, wait(100)]);
    assert.equal(rowY(unhovered, 'v1.2.0-beta.45'), y45, 'no scrollbar before the pointer enters');

    const hovered = [...page, { op: 'move', ...inside }, wait(300)];
    const jumped = await run(bin, dist, [...hovered, track, wait(100)]);
    const last = rowY(jumped, 'v1.2.0-beta.1');
    assert.ok(last > area.y && last < area.y + area.h, `a press near the track's end shows the last tag (${last})`);

    const left = await run(bin, dist, [...hovered, { op: 'exit' }, wait(900), track, wait(100)]);
    assert.equal(rowY(left, 'v1.2.0-beta.45'), y45, 'the scrollbar hides after the pointer leaves');
  });

  test('Drawer opens modal, updates goal, and closes on Cancel and Escape', async () => {
    const page = openPage('Drawer', 'Open Drawer');
    const trigger = get(await run(bin, dist, page), 'button', 'Open Drawer');
    const opened = [...page, click(trigger), waitText('Move Goal'), wait(300)];
    const open = await run(bin, dist, opened);
    const drawer = dialogs(open);
    assert.ok(drawer, 'the drawer is open');
    assert.equal(drawer.name, 'Move Goal');
    assert.equal(drawer.modal, true);
    const inc = get(open, 'button', 'Increase');
    const updated = await run(bin, dist, [...opened, click(inc), waitText('360')]);
    assert.ok(find(updated, (n) => n.name === '360'), 'goal increments inside the drawer');
    const closed = await run(bin, dist, [...opened, click(get(open, 'button', 'Cancel')), wait(800)]);
    assert.equal(dialogs(closed), undefined, 'Cancel closes the drawer');
    const escaped = await run(bin, dist, [...opened, key('Escape'), wait(800)]);
    assert.equal(dialogs(escaped), undefined, 'Escape closes the drawer');
  });

  test('Resizable lays out panels side by side and steps the separator with ArrowRight', async () => {
    const page = openPage('Resizable', 'One');
    const before = await run(bin, dist, page);
    const one = get(before, 'text', 'One');
    const three = get(before, 'text', 'Three');
    assert.ok(one.rect[2] > 0 && three.rect[0] > one.rect[0], 'panels sit side by side');
    const sep = findAll(before, (n) => n.role === 'separator')[0];
    assert.ok(sep, 'the horizontal group has a separator');
    const moved = await run(bin, dist, [...page, click(sep), wait(50), key('ArrowRight'), wait(100)]);
    assert.ok(
      get(moved, 'text', 'Three').rect[0] > three.rect[0],
      'ArrowRight moves the boundary between panels to the right',
    );
  });

  test('Input OTP accepts typed digits and renders each slot', async () => {
    const page = openPage('Input OTP', 'Enter your one-time password.');
    const before = await run(bin, dist, page);
    const input = get(before, 'textbox', 'One-time password');
    const typed = await run(bin, dist, [...page, click(input), { op: 'type', text: '123456' }, waitText('Entered 123456')]);
    for (const digit of ['1', '2', '3', '4', '5', '6']) {
      assert.ok(find(typed, (n) => n.role === 'text' && n.name === digit), `slot renders digit ${digit}`);
    }
  });

  test('Input OTP takes a value set through accessibility, as a screen reader or a test fills it', async () => {
    const page = openPage('Input OTP', 'Enter your one-time password.');
    const set = (value: string) => ({ op: 'a11yAction', role: 'textbox', name: 'One-time password', action: 'setValue', value });
    const filled = await run(bin, dist, [...page, set('123'), waitText('Entered 123'), set('123456'), waitText('Entered 123456')]);
    assert.ok(find(filled, (n) => n.role === 'status' && n.value === 'Entered 123456'), 'the status reads the whole code');
  });

  test('Command filters items by typed search and shows Empty when nothing matches', async () => {
    const page = openPage('Command', 'Suggestions');
    const before = await run(bin, dist, page);
    const input = find(before, (n) => n.role === 'combobox' || n.role === 'textbox');
    assert.ok(input, 'Command input is present');
    const filtered = await run(bin, dist, [...page, click(input), { op: 'type', text: 'set' }, wait(100)]);
    assert.ok(find(filtered, (n) => n.role === 'option' && (n.name ?? '').includes('Settings')), 'Settings matches');
    assert.equal(find(filtered, (n) => n.role === 'option' && (n.name ?? '').includes('Calendar')), undefined, 'Calendar is filtered out');
    const empty = await run(bin, dist, [...page, click(input), { op: 'type', text: 'zzz' }, waitText('No results found.')]);
    assert.ok(find(empty, (n) => n.name === 'No results found.'), 'Empty message renders when nothing matches');
  });

  test('Carousel advances slides via Next/Previous buttons and Arrow keys', async () => {
    const page = openPage('Carousel', 'Next slide');
    const before = await run(bin, dist, [...page, wait(100)]);
    const prev = get(before, 'button', 'Previous slide');
    const next = get(before, 'button', 'Next slide');
    assert.equal(prev.states?.disabled, true, 'Previous slide starts disabled on slide 1');
    assert.equal(next.states?.disabled, undefined, 'Next slide starts enabled');

    const moved = await run(bin, dist, [...page, wait(100), click(next), wait(100)]);
    assert.equal(get(moved, 'button', 'Previous slide').states?.disabled, undefined, 'Previous slide enables on slide 2');
    assert.equal(get(moved, 'button', 'Next slide').states?.disabled, undefined, 'Next slide stays enabled on slide 2');

    const back = await run(bin, dist, [...page, wait(100), click(next), wait(100), click(get(moved, 'button', 'Previous slide')), wait(100)]);
    assert.equal(get(back, 'button', 'Previous slide').states?.disabled, true, 'Previous slide disables back on slide 1');

    const end = await run(bin, dist, [...page, wait(100), click(next), wait(50), click(next), wait(50), click(next), wait(50), click(next), wait(100)]);
    assert.equal(get(end, 'button', 'Next slide').states?.disabled, true, 'Next slide disables on the last slide');
  });

  test('Calendar selects a day, updates status, and advances to the next month', async () => {
    const page = openPage('Calendar', 'December 2026');
    const before = await run(bin, dist, page);
    const dec18 = get(before, 'button', 'Friday, December 18th, 2026');
    const dec19 = get(before, 'button', 'Saturday, December 19th, 2026');
    assert.ok(dec18.rect[2] >= 24 && dec18.rect[3] >= 24, `day cell has usable size (${dec18.rect.join(',')})`);
    assert.ok(dec19.rect[0] >= dec18.rect[0] + dec18.rect[2] - 1, 'adjacent days sit side-by-side in the week row');
    const selected = await run(bin, dist, [...page, click(dec18), waitText('Selected 2026-12-18')]);
    assert.ok(
      find(selected, (n) => n.role === 'status' && (n as Node & { value?: string }).value === 'Selected 2026-12-18'),
      'status updates to selected day',
    );
    const nextMonth = await run(bin, dist, [...page, click(get(before, 'button', 'Go to the Next Month')), waitText('January 2027')]);
    assert.ok(
      find(nextMonth, (n) => n.role === 'status' && (n as Node & { value?: string }).value === 'January 2027'),
      'month caption advances to January 2027',
    );
  });

  test('Sonner mounts with zero visible boxes on the first screen, shows a toast, and dismisses it', async () => {
    // First-screen parity: Toaster exposes Chromium's empty 0-height landmark region when idle.
    const idleRegion = find(index, (n) => n.role === 'region' && n.name === 'Notifications alt+T');
    assert.ok(idleRegion, 'idle Toaster exposes the Notifications alt+T landmark region');
    assert.equal(idleRegion.rect[3], 0, 'idle Toaster landmark has zero height on the first screen');

    const page = openPage('Sonner', 'Show Toast');
    const before = await run(bin, dist, page);
    const successBtn = get(before, 'button', 'Success');
    const shown = await run(bin, dist, [...page, click(successBtn), waitText('Profile saved')]);
    assert.ok(find(shown, (n) => n.name === 'Profile saved'), 'toast renders with title');
    const [x, , width] = get(shown, 'region', 'Notifications alt+T').rect;
    const plain = click(get(before, 'button', 'Show Toast'));
    const success = click(successBtn);
    for (const order of [
      [plain, success],
      [success, plain],
    ]) {
      const stack = await run(bin, dist, [...page, ...order, waitText('Event has been created'), waitText('Profile saved')]);
      const [left, , w] = get(stack, 'region', 'Notifications alt+T').rect;
      assert.deepEqual([left, w], [x, width], 'adding a longer toast in either order keeps the same column');
    }
    const dismissBtn = get(shown, 'button', 'Dismiss');
    const dismissed = await run(bin, dist, [...page, click(successBtn), waitText('Profile saved'), click(dismissBtn), wait(100)]);
    assert.equal(find(dismissed, (n) => n.name === 'Profile saved'), undefined, 'toast dismisses after action click');
  });
});
