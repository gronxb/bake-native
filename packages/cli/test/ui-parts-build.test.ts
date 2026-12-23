// pnpm exec vitest run packages/cli/test/ui-parts-build.test.ts
//
// `bake build` and `bake dev` stop at an app that has cascade layers and uses a ready-made part whose
// layer (`bake-ui`) it does not name, and only at such an app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { app, build, RENDERERS, type Renderer, repo, TAILWIND } from './built-app.ts';

const source = (renderer: Renderer, body: string, imports: string) =>
  `import { View${imports} } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (<View>${body}</View>); }` : `@{ <View>${body}</View> }`}
`;
const PLAIN = '.app { padding: 16px; }\n';
const LINE = '@layer theme, utilities;\n';
const NAMED = '@layer theme, bake-ui, utilities;\n';

for (const renderer of RENDERERS) {
  const none = source(renderer, '', '');
  const switches = source(renderer, '<Switch value={false} />', ', Switch');
  const slider = source(renderer, '<Slider value={0.5} />', ', Slider');
  for (const [name, css, code, error] of [
    ['Tailwind without a part', LINE + TAILWIND, none, null],
    ['Tailwind with only Switch', LINE + TAILWIND, switches, '`Switch` needs'],
    ['Tailwind with only Slider', LINE + TAILWIND, slider, '`Slider` needs'],
    [
      'Tailwind with only the tag of a switch',
      LINE + TAILWIND,
      source(renderer, '<switch value={false} />', ''),
      '`<switch>` needs',
    ],
    ['no layers', PLAIN, switches, null],
    ['the layer named', NAMED + TAILWIND, switches, null],
  ] as const)
    test(`${renderer}: build, ${name}: ${error ? 'an error' : 'no error'}`, { timeout: 100_000 }, async () => {
      const root = app(renderer, { 'src/styles.css': css }, code);
      if (!error) return void (await build(root, renderer));
      for (const target of ['web', 'windows'])
        await assert.rejects(build(root, renderer, 'production', [target]), (e: any) => {
          const [found, ...more] = e.errors;
          assert.deepEqual(more, []);
          assert.deepEqual(
            [found.loc.file, found.loc.line, found.loc.column, found.rule],
            ['src/styles.css', 1, 0, 'css-parts-layer'],
          );
          assert.ok(found.message.startsWith(error), found.message);
          assert.ok(found.message.includes(`in place of \`${LINE.trim()}\`: \`${NAMED.trim()}\``), found.message);
          return true;
        });
    });

  // What the shadcn starters up to 0.12 have, and Tailwind's own guide. Its reset is for the web.
  test(`${renderer}: build, the whole of Tailwind in one import`, { timeout: 100_000 }, async () => {
    const whole = '@import "tailwindcss" source("./");\n@layer base { * { border-color: red; } }\n';
    const line = '@layer theme, base, bake-ui, components, utilities;';
    const root = app(renderer, { 'src/styles.css': whole }, switches);
    await assert.rejects(build(root, renderer, 'production', ['web']), (e: any) => {
      const [found, ...more] = e.errors;
      assert.deepEqual(more, []);
      assert.deepEqual([found.loc.line, found.rule], [1, 'css-parts-layer']);
      assert.ok(found.message.includes(`at the top of this stylesheet: \`${line}\``), found.message);
      return true;
    });
    writeFileSync(join(root, 'src/styles.css'), `${line}\n${whole}`);
    await build(root, renderer, 'production', ['web']);
  });

  test(`${renderer}: dev, the first part added while it runs, and the line written`, { timeout: 110_000 }, async () => {
    const file = `src/App.${renderer === 'react' ? 'tsx' : 'tsrx'}`;
    const layers = `@layer theme, utilities;\n@layer theme { button { width: 1px; } }\n`;
    const root = app(
      renderer,
      {
        'package.json': JSON.stringify({
          name: 'parts-dev',
          private: true,
          type: 'module',
          dependencies: { [`@bake-native/${renderer}`]: '*', [renderer]: '*' },
        }),
        'src/styles.css': layers,
      },
      none,
    );
    const dev = await startDev(root);
    const save = (path: string, text: string) => {
      writeFileSync(join(root, path), text);
      return dev.next();
    };
    const first = await dev.next();
    assert.equal(first.ok, true, JSON.stringify(first));
    for (const code of [switches, slider]) {
      const refused = await save(file, code);
      assert.equal(refused.ok, false, 'a part without the line');
      const text = JSON.stringify(refused);
      assert.match(text, /css-parts-layer/);
      assert.match(text, /`@layer theme, bake-ui, utilities;`/);
      const written = await save('src/styles.css', layers.replace(LINE, NAMED));
      assert.equal(written.ok, true, `the line written ${JSON.stringify(written)}`);
      const controls = await (
        await fetch(new URL('/@fs/' + join(repo, 'packages/core/src/controls.css').replaceAll('\\', '/'), dev.url))
      ).text();
      assert.match(controls, /@layer bake-controls, theme, bake-ui;/);
      assert.equal((await save('src/styles.css', layers)).ok, false, 'the line taken away');
      assert.equal((await save(file, none)).ok, true, 'the part taken away');
    }
  });
}

/** `bake dev -t web` in `root`; `next()` is its next finished build. */
async function startDev(root: string): Promise<{ url: string; next(): Promise<any> }> {
  const bake = join(repo, 'packages/cli/dist/bake.js');
  const child = spawn(process.execPath, [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  let rest = '';
  const builds: any[] = [];
  let waiting: ((build: any) => void) | undefined;
  const ended = new Promise<never>((_, fail) => child.once('exit', () => fail(new Error(`bake dev ended\n${log}`))));
  ended.catch(() => {});
  onTestFinished(async () => {
    child.kill();
    await ended.catch(() => {});
  });
  child.stderr.on('data', (chunk) => (log += chunk));
  const url = new Promise<string>((found) =>
    child.stdout.on('data', (chunk) => {
      log += chunk;
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const event = JSON.parse(line);
        if (event.event === 'serve') found(event.url);
        if (event.event !== 'build') continue;
        if (waiting) waiting(event);
        else builds.push(event);
        waiting = undefined;
      }
    }),
  );
  return {
    url: await Promise.race([url, ended]),
    next: () => Promise.race([builds.length ? builds.shift() : new Promise((done) => (waiting = done)), ended]),
  };
}
