import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { insertVariantCss } from './variant-imports.ts';
import { ANDROID_VARIANTS, makeVariant, onTarget, out, repo, VARIANTS, WINDOWS_VARIANTS } from './variants.ts';

function fixture(onTestFinished: (cleanup: () => void) => void) {
  const project = mkdtempSync(join(process.env.AGENT_TMP ?? tmpdir(), 'parity5-css-'));
  const name = basename(project);
  onTestFinished(() => {
    Reflect.deleteProperty(VARIANTS, name);
    rmSync(join(out, 'variants', name), { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  });
  function write(file: string, text: string) {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  }
  write('package.json', '{"type":"module"}');
  return { name, project, write };
}

test('comments between CSS imports keep both imports ahead of the parity rules', () => {
  const base = "@import 'tailwindcss';\n/* theme */\n@import './theme.css';\n.app { color: red }";
  const css = insertVariantCss(base, '* { transition: none }');
  expect(css.indexOf('./theme.css')).toBeGreaterThan(css.indexOf('tailwindcss'));
  expect(css.indexOf('transition')).toBeGreaterThan(css.indexOf('./theme.css'));
  expect(css.indexOf('.app')).toBeGreaterThan(css.indexOf('transition'));
});

test('the default stylesheet can import shared CSS outside src', ({ onTestFinished }) => {
  const { name } = fixture(onTestFinished);
  Object.assign(VARIANTS, { [name]: VARIANTS['norrow-shop'] });
  const root = makeVariant(name);
  const styles = readFileSync(join(root, 'src/styles.css'), 'utf8');
  const imported = styles.match(/@import ['"]([^'"]+)['"]/)!;
  expect(readFileSync(resolve(root, 'src', imported[1]), 'utf8')).toBe(
    readFileSync(join(repo, 'examples/norrow/react/src/norrow.css'), 'utf8'),
  );
});

test('direct and transitive imports bundle once in source order, including nested CSS', async ({ onTestFinished }) => {
  const { name, project, write } = fixture(onTestFinished);
  write('src/App.tsx', "import '../shared/first.css'; import './panel'; import '../shared/last.css';");
  write('src/panel/index.ts', "export * from './details.js';");
  write('src/panel/details.js', "import '../../shared/middle.css'; import '../../shared/./first.css';");
  write('shared/first.css', '.first { color: red }');
  write('shared/middle.css', '@import url("nested.css"); .middle { color: green }');
  write('shared/nested.css', '.nested { color: blue }');
  write('shared/last.css', '.last { color: black }');
  Object.assign(VARIANTS, { [name]: { dir: relative(repo, project), app: 'src/App.tsx', patches: [] } });
  const root = makeVariant(name);
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false, rolldownOptions: { input: join(root, 'src/App.tsx') } },
  });
  if (!('output' in result)) throw new Error('Expected one web bundle');
  const css = result.output.find((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
  expect(css?.type === 'asset' && String(css.source).match(/\.\w+/g)).toEqual([
    '.first',
    '.nested',
    '.middle',
    '.last',
  ]);
});

test('missing, package and non-CSS imports are left for the build to resolve', ({ onTestFinished }) => {
  const { name, project, write } = fixture(onTestFinished);
  const source = "import 'pkg/theme.css'; import '../missing.css'; import '../image.png';";
  write('src/App.tsrx', source + " import './Panel.tsrx';");
  write('src/Panel.tsrx', "import './App.tsrx'; import '../theme.css';");
  write('theme.css', '.theme { color: red }');
  write('image.png', 'asset');
  Object.assign(VARIANTS, { [name]: { dir: relative(repo, project), patches: [] } });
  const root = makeVariant(name);
  expect(readFileSync(join(root, 'src/App.tsrx'), 'utf8')).toContain(source);
  const panel = readFileSync(join(root, 'src/Panel.tsrx'), 'utf8');
  const theme = panel.match(/['"]([^'"]+theme.css)['"]/)!;
  expect(readFileSync(resolve(root, 'src', theme[1]), 'utf8')).toContain('.theme');
});

test('no compared page asks the web for the browser control that no other target draws', () => {
  // `appearance="native"` of Octane's Picker and slider is read on the web only. Every other target draws the
  // shared CSS control, so such a page compares two different controls.
  const files = new Set<string>();
  const sources = new Map<string, string>();
  for (const [name, variant] of Object.entries<any>(VARIANTS)) {
    if (variant.gen) sources.set(name, variant.gen.markup);
    for (const file of Object.values<string>(variant.files ?? {})) files.add(join('tests/e2e/parity5', file));
    if (!variant.dir) continue;
    for (const file of readdirSync(join(repo, variant.dir, 'src'), { recursive: true, encoding: 'utf8' }))
      files.add(join(variant.dir, 'src', file));
  }
  for (const file of files)
    if (/\.(tsrx|tsx|jsx)$/.test(file)) sources.set(file.replaceAll('\\', '/'), readFileSync(join(repo, file), 'utf8'));
  for (const known of ['tests/e2e/parity5/screens/A11y.tsrx', 'tests/inbox/src/App.tsrx'])
    expect([...sources.keys()]).toContain(known);
  const native = /\bappearance=(\{\s*)?["'`]native\b/;
  expect(native.test('<Picker appearance="native">')).toBe(true);
  expect([...sources].filter(([, source]) => native.test(source)).map(([name]) => name)).toEqual([]);
});

test('every target compares a screen with text behind a panel that blurs its backdrop, and text on the panel', () => {
  const name = 'app-backdrop-text';
  for (const target of ['web', 'ios', 'mac', 'android', 'windows']) expect(onTarget(name, target), target).toBe(true);
  expect(ANDROID_VARIANTS).toContain(name);
  expect(WINDOWS_VARIANTS).toContain(name);
  const root = makeVariant(name);
  expect(readFileSync(join(root, 'src/App.tsrx'), 'utf8')).toContain('<BackdropText />');
  const source = readFileSync(join(root, 'src/BackdropText.tsrx'), 'utf8');
  for (const blur of ['blur(2px)', 'blur(4px)']) expect(source).toContain(`backdrop-filter: ${blur}`);
  expect(source).toMatch(
    /class="bd-behind[^>]*>[^<]+<\/text>\s*<view class="bd-panel[^>]*bd-blur[^>]*><text class="bd-on"/,
  );
});

test('the web page of ui-about shows the SwiftUI card only when the target it is compared with draws it', () => {
  const source = readFileSync(join(makeVariant('ui-about'), 'src/App.tsrx'), 'utf8');
  const constant = source.match(/^const WEB_SWIFT_UI_CARD =[^;]*;/m)?.[0] ?? '';
  const condition = source.match(/@if \((.*)\) \{\s*<SwiftHost matchContents/)![1];
  const script = `${constant} return ${condition}`;
  const shown = (build: string, comparedWith?: string) =>
    new Function('globalThis', script.replaceAll('import.meta.env.BAKE_TARGET', JSON.stringify(build)))({
      __parity5Target: comparedWith,
    });
  expect(['ios', 'mac', 'android', 'windows'].filter((target) => shown(target))).toEqual(['ios']);
  expect(['ios', 'mac', 'android', 'windows'].filter((target) => shown('web', target))).toEqual(['ios']);
  // The web page alone, compared with nothing.
  expect(shown('web')).toBe(true);
});
