import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { createElement as h, useState } from 'react';
import { reactChecks } from '../../../compiler/compiler.ts';
import { SWIFT_UI_COMPONENTS } from './scope.js';
import { reactRenderer } from '../../native-reconciler.js';
import {
  BottomSheet,
  ContentUnavailableView,
  Form,
  Host,
  LabeledContent,
  Link,
  Section,
  Text,
  Toggle,
  VStack,
  padding,
} from '@bake-native/react/ui/swift-ui';
import * as SwiftUI from '@bake-native/react/ui/swift-ui';

test('the build knows every exported SwiftUI component', () => {
  const exported = Object.keys(SwiftUI).filter((name) => /^[A-Z]/.test(name));
  assert.ok(exported.length > 30);
  assert.deepEqual(Object.keys(SWIFT_UI_COMPONENTS).sort(), exported.sort());
});

test('SwiftUI arrangement forwards the style, axes and both child views', () => {
  function TwoPanes() {
    return h(
      Host,
      null,
      h(SwiftUI.ArrangementView, {
        arrangement: 'split',
        axes: 'vertical',
        children: [h(Text, { key: 'editor' }, 'Editor'), h(Text, { key: 'preview' }, 'Preview')],
      }),
    );
  }
  const root = reactRenderer.createRoot({ id: 'native' });
  onTestFinished(() => root.dispose());
  const { commands } = root.prepare(TwoPanes, {}).batch;
  const panes = commands.find((c) => c.type === 'swiftui-arrangementview');
  assert.equal(panes.props.arrangement, 'split');
  assert.equal(panes.props.axes, 'vertical');
  assert.equal(commands.filter((c) => c.type === 'swiftui-text').length, 2);
});

test('a glass toolbar button keeps its circular border shape and accessible label', (t) => {
  function Toolbar() {
    return h(
      Host,
      null,
      h(SwiftUI.Button, {
        label: 'Show keyboard',
        systemImage: 'keyboard',
        modifiers: [SwiftUI.buttonStyle('glass'), SwiftUI.buttonBorderShape('circle'), SwiftUI.labelStyle('iconOnly')],
      }),
    );
  }
  const root = reactRenderer.createRoot({ id: 'native' });
  onTestFinished(() => root.dispose());
  const button = root.prepare(Toolbar, {}).batch.commands.find((c) => c.type === 'swiftui-button');
  assert.equal(button.props.label, 'Show keyboard');
  assert.deepEqual(button.props.modifiers, [
    { $type: 'buttonStyle', style: 'glass' },
    { $type: 'buttonBorderShape', shape: 'circle' },
    { $type: 'labelStyle', style: 'iconOnly' },
  ]);
});

test('an empty SwiftUI form bakes its title, symbol and description as a native row', () => {
  function Screen() {
    return h(
      Host,
      null,
      h(
        Form,
        null,
        h(
          Section,
          null,
          h(ContentUnavailableView, {
            title: 'No saved computers',
            systemImage: 'laptopcomputer.and.iphone',
            description: 'Scan a pairing code to add a computer.',
          }),
        ),
      ),
    );
  }

  const root = reactRenderer.createRoot({ id: 'native' });
  const row = root.prepare(Screen, {}).batch.commands.find((c) => c.type === 'swiftui-contentunavailableview');
  assert.equal(row.props.title, 'No saved computers');
  assert.equal(row.props.systemImage, 'laptopcomputer.and.iphone');
  assert.equal(row.props.description, 'Scan a pairing code to add a computer.');
  root.dispose();
});

test('a native settings form keeps link destinations and the values of labeled rows', () => {
  function Settings() {
    return h(
      Host,
      null,
      h(
        Form,
        null,
        h(
          Section,
          null,
          h(LabeledContent, { label: 'Device' }, h(Text, null, 'Studio Mac')),
          h(Link, { label: 'Privacy Policy', destination: 'https://example.com/privacy' }),
        ),
      ),
    );
  }

  const root = reactRenderer.createRoot({ id: 'native' });
  const ops = root.prepare(Settings, {}).batch.commands;
  const link = ops.find((c) => c.type === 'swiftui-link');
  assert.equal(link.props.label, 'Privacy Policy');
  assert.equal(link.props.destination, 'https://example.com/privacy');
  const row = ops.find((c) => c.type === 'swiftui-labeledcontent');
  assert.equal(row.props.label, 'Device');
  assert.ok(ops.some((c) => c.type === '#text' && c.props.value === 'Studio Mac'));
  root.dispose();
});

test('a trailing swipe action removes its saved row without selecting the row or its neighbor', (t) => {
  const selected = [];
  function SavedComputers() {
    const [names, setNames] = useState(['Studio', 'Desktop']);
    const rows = names.map((name) =>
      h(
        SwiftUI.SwipeActions,
        { key: name },
        h(SwiftUI.Button, { label: name, onPress: () => selected.push(name) }),
        h(
          SwiftUI.SwipeActionGroup,
          { edge: 'trailing', allowsFullSwipe: false },
          h(SwiftUI.Button, {
            label: `Delete ${name}`,
            role: 'destructive',
            onPress: () => setNames((old) => old.filter((saved) => saved !== name)),
          }),
        ),
      ),
    );
    return h(Host, null, h(Form, null, h(Section, null, rows)));
  }
  const commits = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify(name) {
        return { type: name.slice(2).toLowerCase(), priority: 'discrete' };
      },
    },
    updates: {
      classify() {
        return 'update';
      },
    },
    prepareBatch(_, batch) {
      return {
        apply() {
          commits.push(batch.commands);
        },
      };
    },
  });
  onTestFinished(() => root.dispose());
  const baked = root.prepare(SavedComputers, {}).batch.commands;
  root.render(SavedComputers, {});
  const groups = baked.filter((c) => c.op === 'create' && c.type === 'swiftui-swipeactiongroup');
  assert.deepEqual(
    groups.map((c) => c.props),
    [
      { edge: 'trailing', allowsFullSwipe: false },
      { edge: 'trailing', allowsFullSwipe: false },
    ],
  );
  const [studio, desktop] = baked.filter((c) => c.op === 'create' && c.type === 'swiftui-swipeactions');
  const removeStudio = baked.find((c) => c.props?.label === 'Delete Studio');
  assert.equal(removeStudio.props.role, 'destructive');
  root.dispatchEvent(baked.find((c) => c.id === removeStudio.id && c.type === 'press').listener.id, {});
  assert.ok(commits.at(-1).some((c) => c.op === 'remove' && c.id === studio.id));
  assert.ok(!commits.at(-1).some((c) => c.id === desktop.id));
  assert.deepEqual(selected, []);
});

test('a native toggle updates the baked status text without replacing either control', () => {
  function Settings() {
    const [enabled, setEnabled] = useState(false);
    return h(
      Host,
      null,
      h(
        VStack,
        { modifiers: [padding({ all: 12 })] },
        h(Toggle, { label: 'Notifications', isOn: enabled, onIsOnChange: setEnabled }),
        h(Text, null, enabled ? 'Enabled' : 'Disabled'),
      ),
    );
  }

  const commits = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify(name) {
        return { type: name.slice(2).toLowerCase(), priority: 'discrete' };
      },
    },
    updates: {
      classify() {
        return 'update';
      },
    },
    prepareBatch(_, batch) {
      return {
        apply() {
          commits.push(batch.commands);
        },
      };
    },
  });
  const baked = root.prepare(Settings, {}).batch.commands;
  root.render(Settings, {});
  assert.deepEqual(commits[0], baked);

  const toggle = baked.find((c) => c.type === 'swiftui-toggle');
  const label = baked.find((c) => c.type === '#text' && c.props.value === 'Disabled');
  assert.equal(toggle.props.isOn, false);
  assert.deepEqual(baked.find((c) => c.type === 'swiftui-vstack').props.modifiers, [{ $type: 'padding', all: 12 }]);
  const listener = baked.find((c) => c.id === toggle.id && c.type === 'isonchange').listener;

  root.dispatchEvent(listener.id, { isOn: true });
  const update = commits.at(-1);
  assert.ok(update.every((c) => c.op === 'update'));
  assert.equal(update.find((c) => c.id === toggle.id).props.isOn, true);
  assert.equal(update.find((c) => c.id === label.id).props.value, 'Enabled');
  root.dispose();
});

test('baking a screen with a SwiftUI descendant outside its Host reports the supported rewrite', () => {
  function Status() {
    return h(Text, null, 'Ready');
  }
  function Screen() {
    return h('div', null, h(Status));
  }
  const root = reactRenderer.createRoot({ id: 'native' });
  assert.throws(() => root.prepare(Screen, {}), /ui-swift-ui-host.*Wrap.*<Host>.*@bake-native\/react\/ui\/swift-ui/);
});

test('a full-screen cover can wait for the settings sheet to finish dismissing', (t) => {
  function Settings() {
    const [open, setOpen] = useState(true);
    const [billing, setBilling] = useState(false);
    return h(
      Host,
      null,
      h(
        BottomSheet,
        { isPresented: open, onIsPresentedChange: setOpen, onDismiss: () => setBilling(true) },
        h(Text, null, 'Settings'),
      ),
      h(BottomSheet, { isPresented: billing, fullScreen: true }, h(Text, null, 'Billing')),
    );
  }

  const commits = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify(name) {
        return { type: name.slice(2).toLowerCase(), priority: 'discrete' };
      },
    },
    updates: {
      classify() {
        return 'update';
      },
    },
    prepareBatch(_, batch) {
      return {
        apply() {
          commits.push(batch.commands);
        },
      };
    },
  });
  onTestFinished(() => root.dispose());
  const baked = root.prepare(Settings, {}).batch.commands;
  root.render(Settings, {});
  const [settings, billing] = baked.filter((c) => c.op === 'create' && c.type === 'swiftui-bottomsheet');
  const listener = (type) => baked.find((c) => c.id === settings.id && c.type === type).listener.id;
  assert.equal(billing.props.isPresented, false);
  assert.equal(billing.props.fullScreen, true);

  root.dispatchEvent(listener('ispresentedchange'), { isPresented: false });
  assert.equal(commits.at(-1).find((c) => c.id === settings.id).props.isPresented, false);
  assert.ok(!commits.at(-1).some((c) => c.id === billing.id));

  root.dispatchEvent(listener('dismiss'), {});
  assert.equal(commits.at(-1).find((c) => c.id === billing.id).props.isPresented, true);
});

test('ContextMenu renders compound Trigger, Items (including nested Menu), and Preview slots and dispatches item actions', () => {
  const actions = [];
  function PostCard() {
    return h(
      Host,
      null,
      h(
        SwiftUI.ContextMenu,
        null,
        h(SwiftUI.ContextMenu.Trigger, null, h(Text, null, 'T3 Code hit 100K stars')),
        h(
          SwiftUI.ContextMenu.Items,
          null,
          h(SwiftUI.Button, {
            label: 'Share',
            systemImage: 'square.and.arrow.up',
            onPress: () => actions.push('share'),
          }),
          h(SwiftUI.Divider, null),
          h(
            SwiftUI.Menu,
            { label: '@maria_rcks' },
            h(SwiftUI.Button, {
              label: 'Mute',
              role: 'destructive',
              onPress: () => actions.push('mute'),
            }),
          ),
        ),
        h(SwiftUI.ContextMenu.Preview, null, h(VStack, { spacing: 8 }, h(Text, null, 'Expanded post preview'))),
      ),
    );
  }

  const root = reactRenderer.createRoot({
    id: 'native',
    events: {
      classify(name) {
        return { type: name.slice(2).toLowerCase(), priority: 'discrete' };
      },
    },
    updates: { classify: () => 'update' },
    prepareBatch: () => ({ apply() {} }),
  });
  onTestFinished(() => root.dispose());
  const baked = root.prepare(PostCard, {}).batch.commands;
  root.render(PostCard, {});

  assert.ok(baked.some((c) => c.op === 'create' && c.type === 'swiftui-contextmenu'));
  assert.ok(baked.some((c) => c.op === 'create' && c.type === 'swiftui-contextmenutrigger'));
  assert.ok(baked.some((c) => c.op === 'create' && c.type === 'swiftui-contextmenuitems'));
  assert.ok(baked.some((c) => c.op === 'create' && c.type === 'swiftui-contextmenupreview'));
  const mute = baked.find((c) => c.op === 'create' && c.props?.label === 'Mute');
  assert.equal(mute.props.role, 'destructive');
  root.dispatchEvent(baked.find((c) => c.id === mute.id && c.type === 'press').listener.id, {});
  assert.deepEqual(actions, ['mute']);
});

test('ContextMenu flat aliases match compound properties', () => {
  assert.equal(SwiftUI.ContextMenu.Trigger, SwiftUI.ContextMenuTrigger);
  assert.equal(SwiftUI.ContextMenu.Items, SwiftUI.ContextMenuItems);
  assert.equal(SwiftUI.ContextMenu.Preview, SwiftUI.ContextMenuPreview);
});

test('reactChecks validates ContextMenu compound members on iOS and rejects unsupported props and every other target', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-sui-ctx-'));
  const srcDir = join(dir, 'src');
  mkdirSync(srcDir, { recursive: true });
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  function vlq(n) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let v = n < 0 ? (-n << 1) + 1 : n << 1;
    let out = '';
    do {
      let digit = v & 31;
      v >>>= 5;
      if (v > 0) digit |= 32;
      out += chars[digit];
    } while (v > 0);
    return out;
  }

  async function runCheck(target, filename, code) {
    const file = join(srcDir, filename);
    writeFileSync(file, code);
    const lines = code.split('\n');
    let prevOrigLine = 0;
    let prevOrigCol = 0;
    const mappings = lines
      .map((line, lineIdx) => {
        const idx = line.indexOf('<');
        if (idx < 0) return '';
        const col = idx + 1;
        const seg = vlq(0) + vlq(0) + vlq(lineIdx - prevOrigLine) + vlq(col - prevOrigCol);
        prevOrigLine = lineIdx;
        prevOrigCol = col;
        return seg;
      })
      .join(';');
    const checks = reactChecks(dir, target);
    await checks.plugin.generateBundle.call(
      { getModuleIds: () => [], getModuleInfo: () => null },
      { dir },
      {
        'app.js': {
          type: 'chunk',
          fileName: 'app.js',
          map: { sources: [`src/${filename}`], sourcesContent: [code], mappings },
        },
      },
    );
    return checks.errors;
  }

  const validSource = `import { Host, ContextMenu, Button, Text, padding } from '@bake-native/react/ui/swift-ui';
export function App() {
  return (
    <Host>
      <ContextMenu modifiers={[padding({ all: 8 })]}>
        <ContextMenu.Trigger modifiers={[padding({ all: 4 })]}>
          <Text>Card</Text>
        </ContextMenu.Trigger>
        <ContextMenu.Items>
          <Button label="Copy" systemImage="doc.on.doc" onPress={() => {}} />
        </ContextMenu.Items>
        <ContextMenu.Preview modifiers={[padding({ all: 12 })]}>
          <Text>Full card</Text>
        </ContextMenu.Preview>
      </ContextMenu>
    </Host>
  );
}
`;

  assert.deepEqual(await runCheck('ios', 'App.tsx', validSource), []);

  for (const target of ['android', 'mac', 'windows']) {
    const refused = (await runCheck(target, 'App.tsx', validSource)).filter((e) => e.id === 'ui-swift-ui-target');
    for (const name of ['ContextMenu', 'ContextMenuTrigger', 'ContextMenuItems', 'ContextMenuPreview'])
      assert.ok(
        refused.some((e) => e.subject === name),
        `${target}: ${name}`,
      );
  }

  const menu = (props, children) => `import * as S from '@bake-native/react/ui/swift-ui';
import { Menu, MenuLabel, Host, Text } from '@bake-native/react/ui/swift-ui';
import { createElement } from 'react';
export const App = ({ on }) => (
  <Host>
    <Menu ${props}>
      ${children}
    </Menu>
  </Host>
);
`;
  for (const [i, label] of [
    '<Menu.Label><Text>Chat</Text></Menu.Label>',
    '<><MenuLabel><Text>Chat</Text></MenuLabel></>',
    '{on ? <S.Menu.Label><Text>Chat</Text></S.Menu.Label> : null}',
    '{createElement(Menu.Label, null, "Chat")}',
  ].entries()) {
    const errors = await runCheck('ios', `Both${i}.tsx`, menu('label="More" systemImage="ellipsis"', label));
    assert.deepEqual(
      errors.map((e) => [e.id, e.subject]),
      [['ui-prop', 'systemImage']],
      label,
    );
    assert.deepEqual(await runCheck('ios', `Label${i}.tsx`, menu('label="More"', label)), [], label);
    const nameless = await runCheck('ios', `NoName${i}.tsx`, menu('', label));
    assert.deepEqual(
      nameless.map((e) => [e.id, e.subject]),
      [['ui-prop', 'label']],
      label,
    );
  }
  const inner = '<Menu.Label><Text>a</Text></Menu.Label><Menu label="b" systemImage="bell"><Text>c</Text></Menu>';
  assert.deepEqual(await runCheck('ios', 'Inner.tsx', menu('label="a"', inner)), [], 'the symbol of the menu inside');
  const own = '<Menu.Label><Text>a</Text></Menu.Label>';
  for (const [i, empty] of [
    'label=""',
    "label={' '}",
    'label={``}',
    'label={undefined}',
    "{...{ label: '' }}",
  ].entries())
    assert.deepEqual(
      (await runCheck('ios', `Empty${i}.tsx`, menu(empty, own))).map((e) => e.subject),
      ['label'],
      empty,
    );
  for (const [i, given] of ["label={on ? 'a' : 'b'}", 'label={on}', "{...{ label: 'a' }}"].entries())
    assert.deepEqual(await runCheck('ios', `Given${i}.tsx`, menu(given, own)), [], given);
  assert.deepEqual(await runCheck('ios', 'Plain.tsx', menu('', '<Text>Mute</Text>')), [], 'without a Menu.Label');

  const badSource = `import { Host, ContextMenu } from '@bake-native/react/ui/swift-ui';
export function Bad() {
  return (
    <Host>
      <ContextMenu>
        <ContextMenu.Items bogus="nope" />
      </ContextMenu>
    </Host>
  );
}
`;
  const badErrors = await runCheck('ios', 'Bad.tsx', badSource);
  assert.ok(badErrors.some((e) => e.id === 'ui-prop' && e.subject === 'bogus'));

  const flatAndNamespaceSource = `import * as S from '@bake-native/react/ui/swift-ui';
import { ContextMenuTrigger, ContextMenuItems, ContextMenuPreview, padding } from '@bake-native/react/ui/swift-ui';
export function Both() {
  return (
    <S.Host>
      <S.ContextMenu>
        <S.ContextMenu.Trigger modifiers={[padding({ all: 4 })]}>
          <S.Text>NS</S.Text>
        </S.ContextMenu.Trigger>
        <S.ContextMenu.Items>
          <S.Button label="Copy" onPress={() => {}} />
        </S.ContextMenu.Items>
        <S.ContextMenu.Preview>
          <S.Text>NS Preview</S.Text>
        </S.ContextMenu.Preview>
      </S.ContextMenu>
      <S.ContextMenu>
        <ContextMenuTrigger>
          <S.Text>Flat</S.Text>
        </ContextMenuTrigger>
        <ContextMenuItems>
          <S.Button label="Share" onPress={() => {}} />
        </ContextMenuItems>
        <ContextMenuPreview>
          <S.Text>Flat Preview</S.Text>
        </ContextMenuPreview>
      </S.ContextMenu>
    </S.Host>
  );
}
`;
  assert.deepEqual(await runCheck('ios', 'Both.tsx', flatAndNamespaceSource), []);

  const computedDynamicSource = `import { Host, ContextMenu } from '@bake-native/react/ui/swift-ui';
export function Dynamic(props: { Items: any }) {
  const Items = props.Items;
  const Comp = ContextMenu[Items];
  return <Host><Comp bogus="ok" /></Host>;
}
`;
  const computedErrors = await runCheck('ios', 'Dynamic.tsx', computedDynamicSource);
  assert.ok(!computedErrors.some((e) => e.id === 'ui-prop' && e.subject === 'bogus'));
});

test('ContextMenu slots throw ui-swift-ui-host when rendered outside a Host', () => {
  for (const Comp of [
    SwiftUI.ContextMenu,
    SwiftUI.ContextMenu.Trigger,
    SwiftUI.ContextMenu.Items,
    SwiftUI.ContextMenu.Preview,
  ]) {
    function Outside() {
      return h('div', null, h(Comp, null));
    }
    const root = reactRenderer.createRoot({ id: 'native' });
    assert.throws(() => root.prepare(Outside, {}), /ui-swift-ui-host/);
  }
});

test('Menu.Label is a slot of its own, and the other children stay the items', () => {
  assert.equal(SwiftUI.Menu.Label, SwiftUI.MenuLabel);
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    prepareBatch: () => ({ apply() {} }),
  });
  onTestFinished(() => root.dispose());
  const Chat = () =>
    h(
      Host,
      null,
      h(
        SwiftUI.Menu,
        { label: 'More' },
        h(SwiftUI.Menu.Label, { modifiers: [padding({ all: 4 })] }, h(Text, null, 'Chat')),
        h(SwiftUI.Button, { label: 'Mute' }),
      ),
    );
  const made = root.prepare(Chat, {}).batch.commands.filter((c) => c.op === 'create');
  assert.deepEqual(
    made.map((c) => c.type).filter((type) => /menu|button/.test(type)),
    ['swiftui-menu', 'swiftui-menulabel', 'swiftui-button'],
  );
});
