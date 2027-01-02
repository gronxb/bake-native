// node --test tests/built-in-views        (also run by tools/check.ts; runs on macOS and Windows)
//
// Built-in views as host elements (packages/octane/compiler/lower-views.ts). The app renders one card three
// ways: `View` and `Text` the build turns into host elements (Views.tsrx), the components
// themselves (Components.tsrx) and the host elements written out (Hosts.tsrx). Built for a native
// target and mounted with a stub host:
//   - all three mount the same tree, so the rewrite renders what the components render
//   - Views mounts with the ops of Hosts, so a built-in view costs what its host element costs
//   - Components does not, which is what the comparison above is worth
// On the web the rewrite gives `div` and `span`, in one template for the card and one for a row.
// And a finding on a line the build rewrote names the line the author wrote.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { defaultHermesc, nativeTool } from '../../packages/cli/dist/internal.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

/** Why a native build cannot run here, or null. */
function nativeUnavailable() {
  const hermesc = defaultHermesc();
  if (!hermesc || !existsSync(hermesc)) return 'hermesc is not built (pnpm hermes, or BAKE_HERMESC)';
  try {
    nativeTool('bake-css-lint');
  } catch (e) {
    return `bake-css-lint is unavailable: ${String(e.message).split('\n')[0]}`;
  }
  return null;
}

function prepareApp(dir: string) {
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const src = join(here, 'app/src');
  // Only the renderer-side control uses private host tags. Keep it outside the authored app.
  symlinkSync(src, join(dir, 'hosts'), 'junction');
  cpSync(src, join(dir, 'src'), { recursive: true, filter: (file) => file !== join(src, 'Hosts.tsrx') });
}

/** Builds the app for a native target and returns the commands of its first commit. */
function firstCommit() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-built-in-views-'));
  try {
    prepareApp(dir);
    // Host elements mount from templates and components by create only with host templates on
    // (opt-in since f3f6cc676): that difference is how the test tells the two paths apart.
    const built = spawnSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'windows', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, BAKE_HOST_TEMPLATES: '1' },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout.slice(0, 2000));
    const batches = [];
    const context = createContext({
      __host: {
        post(channel, json) {
          if (channel === 'batch') batches.push(JSON.parse(json));
        },
      },
      console,
      queueMicrotask,
      Math,
      Date,
      JSON,
      Intl,
      performance: { now: () => 0 },
    });
    context.globalThis = context;
    // Register the emitted JS factories before the entry runs. This host exercises
    // post(), so installing a fake JSI bridge for evalChunk would change the driver.
    const chunks = join(dir, 'dist/windows/chunks');
    if (existsSync(chunks)) {
      Object.defineProperty(context, '__bnChunk', {
        configurable: true,
        set(registry) {
          Object.defineProperty(context, '__bnChunk', { value: registry, writable: true });
          for (const filename of readdirSync(chunks)) {
            if (filename.endsWith('.js'))
              runInContext(readFileSync(join(chunks, filename), 'utf8'), context, { filename });
          }
        },
      });
    }
    runInContext(readFileSync(join(dir, 'dist/windows/app.js'), 'utf8'), context, { filename: 'app.js' });
    return batches[0]?.commands ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The host tree the commands build, by node id: `{ type, props, children }` (a prop that is null
 * or undefined is no prop), and for each id how it was made (`create`, or the template or
 * template run it came from, with the size of the program).
 */
function mount(commands) {
  const nodes = new Map();
  const made = new Map();
  const place = (parent, id, before) => {
    // The root container is the host's: no command creates it.
    if (!nodes.has(parent)) nodes.set(parent, { type: '#root', props: {}, children: [] });
    const siblings = nodes.get(parent).children;
    const at = before == null ? -1 : siblings.indexOf(before);
    if (at < 0) siblings.push(id);
    else siblings.splice(at, 0, id);
  };
  const create = (id, type, props, how) => {
    nodes.set(id, {
      type,
      props: Object.fromEntries(Object.entries(props ?? {}).filter(([, value]) => value != null)),
      children: [],
    });
    made.set(id, how);
  };
  for (const c of commands) {
    if (c.op === 'create') create(c.id, c.type, c.props, 'create');
    else if (c.op === 'insert') place(c.parent, c.id, c.before);
    else if (c.op === 'mount-template') {
      c.shape.forEach((node, i) => create(c.nodes[i].id, node.type, c.nodes[i].props, `template of ${c.shape.length}`));
      c.shape.forEach((node, i) =>
        place(node.parent < 0 ? c.parent : c.nodes[node.parent].id, c.nodes[i].id, node.parent < 0 ? c.before : null),
      );
    } else if (c.op === 'mount-template-run') {
      const program = c.program.nodes;
      const slots = c.values.length / c.count;
      for (let run = 0; run < c.count; run++) {
        const first = c.firstId + run * program.length;
        program.forEach((node, i) => {
          const props = { ...node.props };
          for (const b of node.bindings ?? []) props[b.name] = c.values[run * slots + b.valueIndex];
          create(first + i, node.type, props, `run of ${program.length}`);
        });
        program.forEach((node, i) =>
          place(node.parent < 0 ? c.parent : first + node.parent, first + i, node.parent < 0 ? c.before : null),
        );
      }
    }
  }
  const tree = (id) => {
    const n = nodes.get(id);
    return { type: n.type, props: n.props, children: n.children.map(tree) };
  };
  const how = (id) => [made.get(id), ...nodes.get(id).children.flatMap(how)];
  const byId = (name) => [...nodes].find(([, n]) => n.props.id === name)?.[0];
  return { tree, how, byId };
}

test('a built-in view mounts the tree its component mounts, with the ops of its host element', (t) => {
  const why = nativeUnavailable();
  if (why) {
    t.skip(why);
    return;
  }
  const { tree, how, byId } = mount(firstCommit());
  const card = (name) => {
    const container = byId(name);
    assert.notEqual(container, undefined, `no <div id="${name}"> in the first commit`);
    return { tree: tree(container).children, how: how(container).slice(1) };
  };
  const views = card('views'),
    components = card('components'),
    hosts = card('hosts');

  // The card is there, as host elements: a row is a bake-container with two texts and a bar.
  const rows = hosts.tree[0].children.filter((n) => n.props.class === 'row');
  assert.deepEqual(
    rows.map((row) => row.children.map((n) => n.type)),
    Array(3).fill(['bake-text', 'bake-container', 'bake-text']),
  );
  assert.deepEqual(hosts.tree[0].props, {
    class: 'card card-warm',
    id: 'card-ada',
    'data-testid': 'card',
    'aria-label': 'Ada Lovelace',
  });
  // Text children: literal text around a value, a bound signal, and text over several lines.
  const text = (node) => (node.type === '#text' ? String(node.props.value) : node.children.map(text).join(''));
  const texts = Object.fromEntries(
    hosts.tree[0].children.filter((n) => n.type === 'bake-text').map((n) => [n.props.class, text(n)]),
  );
  assert.deepEqual(texts, { hello: 'Hello Ada Lovelace!', rate: '60 per second', note: 'Updated 3 lists today' });

  assert.deepEqual(views.tree, hosts.tree, 'Views.tsrx mounts another tree than the host elements written out');
  assert.deepEqual(
    components.tree,
    hosts.tree,
    'the View and Text components mount another tree than the host elements they render',
  );
  assert.deepEqual(views.how, hosts.how, 'Views.tsrx mounts with other ops than the host elements written out');
  assert.notDeepEqual(components.how, hosts.how, 'Components.tsrx did not go through the components');
});

test('on the web a built-in view compiles to the template of its div or span', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-built-in-views-web-'));
  try {
    prepareApp(dir);
    const built = spawnSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'web', '--json'], {
      encoding: 'utf8',
    });
    assert.equal(built.status, 0, built.stderr + built.stdout.slice(0, 2000));
    const assets = join(dir, 'dist/web/assets');
    const js = readdirSync(assets)
      .filter((f) => f.endsWith('.js'))
      .map((f) => readFileSync(join(assets, f), 'utf8'))
      .join('\n');
    // Views.tsrx is one template for the card and one for a row, of div and span. Hosts.tsrx has
    // the same two with the native element names, and the components of Components.tsrx have no
    // static class in their templates.
    for (const template of [
      '<div class=head><span class=name></span>',
      '<div class=row><span class=label></span><div class=bar></div><span class=count>',
    ]) {
      const web = template.replaceAll('<div ', '<div data-bn-view ');
      assert.ok(js.includes(web), `no ${web} in the web bundle`);
      assert.ok(
        js.includes(template.replaceAll('div', 'bake-container').replaceAll('span', 'bake-text')),
        `no ${template} with the native element names`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a finding on a rewritten line is reported at the line the author wrote', (t) => {
  const why = nativeUnavailable();
  if (why) {
    t.skip(why);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'bake-built-in-views-lines-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
    mkdirSync(join(dir, 'src'));
    function diagnostics(tail: string) {
      writeFileSync(
        join(dir, 'src/App.tsrx'),
        `import { Text, View } from '@bake-native/octane';

export function App() @{
  <View class="screen" nativeID="screen" accessibilityLabel="Screen">
    <Text class="title" testID="title">Title</Text>
    <View class="card" testID="card" accessibilityLabel="Card" style={{ columnCount: 2 }}><Text accessibilityLabel="label" style={{ float: 'left' }}>Card</Text></View>
    <view class="card" style={{ columnCount: 2 }}><text style={{ float: 'left' }}>Card</text></view>
${tail}
  </View>
}
`,
      );
      const built = spawnSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'windows', '--json'], {
        encoding: 'utf8',
      });
      assert.equal(built.status, 1, built.stderr);
      return JSON.parse(built.stdout).targets.windows.errors.map(
        (e) =>
          `${e.file}:${e.line}:${e.column} ${e.id} ${/\`([\w-]+)(?::[^\`]+)?\`|<(\w+)>/.exec(e.message).slice(1).find(Boolean)}`,
      );
    }
    // The views on line 6 are reported as the elements on line 7 are.
    const styles = [
      'src/App.tsrx:6:135 css-property float',
      'src/App.tsrx:6:137 inline-style-property float',
      'src/App.tsrx:6:78 css-property column-count',
      'src/App.tsrx:6:80 inline-style-property columnCount',
      'src/App.tsrx:7:41 css-property column-count',
      'src/App.tsrx:7:43 inline-style-property columnCount',
      'src/App.tsrx:7:79 css-property float',
      'src/App.tsrx:7:81 inline-style-property float',
    ];
    assert.deepEqual(diagnostics('').sort(), styles);
    // A refused element hides none of them.
    assert.deepEqual(diagnostics('<iframe />').sort(), [...styles, 'src/App.tsrx:8:1 element-iframe iframe']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
