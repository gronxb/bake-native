import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { createApp, templateValues, type BakeTemplate } from '../src/create.ts';
import { RENDERERS, TEMPLATES, templateName } from '../src/templates.ts';

/** The `@supports not (-bake-native: true)` blocks of a stylesheet, which only the web applies. */
function webOnlyBlocks(css: string) {
  return [...css.matchAll(/@supports\s+not\s+\(-bake-native:\s*true\)\s*\{/g)].map(({ index, 0: head }) => {
    let end = index + head.length;
    for (let depth = 1; depth > 0; end++) {
      assert.ok(end < css.length, 'unclosed @supports block');
      if (css[end] === '{') depth++;
      else if (css[end] === '}') depth--;
    }
    return css.slice(index, end);
  });
}

for (const renderer of RENDERERS) {
  for (const template of TEMPLATES) {
    test(`scaffold ${renderer}-${template} from the two independent selections`, () => {
      const dir = mkdtempSync(join(tmpdir(), 'bake-starter-'));
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
      const name = `${renderer}-${template}`;
      assert.equal(templateName(renderer, template), name);
      const values = templateValues({ name: 'sample', renderer, template });
      const original: BakeTemplate = values.TEMPLATE;
      assert.equal(original, template);
      assert.equal(values.STARTER, name);
      const { files } = createApp({ dir, name: 'sample', renderer, template, targets: ['web'] });
      const instructions = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
      assert.ok(instructions.includes('`' + name + '`'));
      const extension = renderer === 'react' ? '.tsx' : '.tsrx';
      assert.ok(instructions.includes('src/App' + extension + '`'));
      assert.ok(instructions.includes(`@bake-native/${renderer}`));
      for (const skill of ['bakenative-app', 'bakenative-native']) {
        const path = `.agents/skills/${skill}/SKILL.md`;
        assert.ok(files.includes(path));
        assert.ok(instructions.includes(path));
        const body = readFileSync(join(dir, path), 'utf8');
        assert.ok(body.split(/\r?\n/).includes(`name: ${skill}`));
        if (skill === 'bakenative-app') assert.ok(body.includes('src/App' + extension + '`'));
      }
      assert.ok(files.includes('src/App' + extension));
      const app = readFileSync(join(dir, 'src/App' + extension), 'utf8');
      assert.match(app, /<text\b[^>]*accessibilityRole="heading"/);
      const button =
        template === 'shadcn'
          ? readFileSync(
              join(dir, 'src/components/ui/button' + (renderer === 'react' ? '.native.tsx' : '.tsrx')),
              'utf8',
            )
          : app;
      assert.match(button, /<pressable\b[^>]*accessibilityRole="button"[^>]*onPress=/);
      for (const file of files.filter(
        (file) => file.startsWith('src/') && file.endsWith(extension) && !file.includes('.web.'),
      )) {
        const source = readFileSync(join(dir, file), 'utf8');
        assert.doesNotMatch(
          source,
          /<(?:View|Text|Pressable|Image|ScrollView|List|TextInput|Switch|Slider|ActivityIndicator|Modal|Svg|WebView|CustomView)\b/,
        );
        assert.doesNotMatch(
          source,
          /<(?:div|span|button|p|h[1-6]|header|footer|main|section|article|nav|aside|ul|ol|li|a|label|form|textarea|select|option|img|hr|br|table|thead|tbody|tr|td|th)\b/,
          `Use BakeNative primitives in ${name}/${file}`,
        );
      }
      if (template === 'blank') {
        assert.match(app, /<view\b[^>]*>[\s\S]*<text\b[^>]*>\s*Hello World\s*<\/text>/);
        assert.ok(app.includes('src/App' + extension));
        assert.ok(app.includes('AGENTS.md'));
        assert.ok(app.includes('Increment') && app.includes('Reset'));
        // Replacing App must leave no starter components or styling on the new screen.
        assert.deepEqual(files.filter((file) => file.startsWith('src/')).sort(), [
          'src/App' + extension,
          'src/styles.css',
        ]);
        const styles = readFileSync(join(dir, 'src/styles.css'), 'utf8');
        // Each starter rule must opt in through an app-specific class.
        const globalStyles = styles.replace(/^\.starter-([\w-]+)\s*\{[^{}]*\}/gm, (_, name) => {
          assert.ok(app.includes('starter-' + name));
          return '';
        });
        assert.doesNotMatch(globalStyles, /@keyframes|\.[a-zA-Z_-]|\b(?:button|svg|span|div)\b/);
        assert.ok(app.includes('https://bake-native.com/docs/quick-start'));
        assert.ok(app.includes('https://bake-native.com/demo/'));
      }
      assert.ok(files.includes('src/styles.css'));
      // Native hosts skip these blocks: the theme, layered rules and color scheme must stay outside.
      const stylesheet = readFileSync(join(dir, 'src/styles.css'), 'utf8');
      for (const block of webOnlyBlocks(stylesheet))
        assert.doesNotMatch(block, /@theme|@layer|color-scheme/, `${name} hides starter styles from native`);
      // Tailwind's production build (Lightning CSS) moves rules of this layer in front of its conditional
      // preflight, which resets them on the web.
      assert.doesNotMatch(stylesheet, /@layer\s+base\s*\{/, `${name} loses its base rules on the web`);
      // Unlayered rules win over every layer: `border-red-500` must beat the starter's own `*` rule.
      for (const [line] of stylesheet.matchAll(/@import\s+"tailwindcss\/utilities\.css"[^;]*;/g))
        assert.doesNotMatch(line, /layer/, `${name} ranks its own rules above the utilities`);
      // Native keeps the browser's 8px page margin, and the preflight that resets it is for the web only.
      assert.match(stylesheet, /body\s*\{\s*margin: 0;/, `${name} keeps the page margin on native`);
      const { dependencies } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const routers = Object.keys(dependencies).filter((name) => name.endsWith('-router'));
      assert.deepEqual(routers, template === 'router' ? ['@bake-native/' + renderer + '-router'] : []);
      if (template === 'router') {
        assert.match(dependencies['@bake-native/screens'], /^link:/);
        assert.ok(!files.includes('native/bake-native-screen/BakeNativeScreen.native.ts'));
        assert.equal(app.match(/<Header /g)?.length, 5);
        assert.match(app, /<RouterProvider/);
        const blank = join(dir, 'blank');
        createApp({ dir: blank, name: 'sample', renderer, template: 'blank', targets: ['web'] });
        assert.deepEqual(readFileSync(join(dir, 'src/styles.css')), readFileSync(join(blank, 'src/styles.css')));
        assert.ok(app.includes("router.push('/about/$name', { params: { name: APP } })"));
        assert.match(app, />\s*Go About\s*<\/pressable>/);
        assert.ok(app.includes("hideTabBarOn: ['/about/$name']"));
        assert.ok(app.includes("hideTabBarOn: ['/message']"));
        assert.ok(app.includes('route.params.name'));
        assert.ok(app.includes('Hello World') && app.includes('https://bake-native.com/demo/'));
        assert.match(app, />\s*Back\s*<\/pressable>/);
        assert.ok(app.includes('router.back()'));
        assert.doesNotMatch(app, /Increment|setCount/);
      }
      if (name === 'react-shadcn') {
        const list = readFileSync(join(dir, 'src/dashboard/project-list.tsx'), 'utf8');
        for (const role of ['table', 'row', 'columnheader', 'cell']) {
          assert.ok(list.includes('accessibilityRole="' + role + '"'));
        }
        const nav = readFileSync(join(dir, 'src/dashboard/navigation.tsx'), 'utf8');
        assert.match(nav, /accessibilityRole="navigation"/);
        assert.match(nav, /aria-pressed=\{filter === name\}/);
      }
      assert.ok(files.filter((file) => /\.tsr?x$/.test(file)).every((file) => file.endsWith(extension)));
      assert.equal(files.includes('components.json'), renderer === 'react' && template === 'shadcn');
      assert.ok(!files.some((file) => file.startsWith('assets/')));
      assert.ok(!files.some((file) => /^(android|ios|macos|windows)\//.test(file)));
    });
  }
}

test('the former tabs API creates the router starter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-alias-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const options = { name: 'sample', renderer: 'react', template: 'tabs', dir } as const;
  assert.equal(templateValues(options).STARTER, 'react-router');
  const { files } = createApp({ ...options, targets: ['web'] });
  assert.ok(files.includes('src/styles.css'));
  assert.ok(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies['@bake-native/react-router']);
});

test('the React shadcn starter ships the selected light and dark tokens', () => {
  const name = 'studio';
  const template = 'shadcn';
  const defaults = templateValues({ name, template });
  assert.equal(defaults.PRIMARY, '#0f766e');
  const pairs = new Set<string>();
  for (const theme of ['teal', 'blue', 'violet', 'orange', 'neutral'] as const) {
    const values = templateValues({ name, template, theme });
    assert.notEqual(values.PRIMARY, values.PRIMARY_DARK);
    pairs.add(values.PRIMARY);
  }
  assert.equal(pairs.size, 5);
  assert.throws(() => templateValues({ name, template, renderer: 'octane', theme: 'orange' }), /--theme/);
  assert.throws(() => templateValues({ name, template: 'router', theme: 'blue' }), /--theme/);
});

test('native starters include the app icons referenced by their selected hosts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-icons-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const { files } = createApp({
    dir,
    name: 'sample',
    renderer: 'react',
    template: 'router',
    targets: ['ios', 'android', 'mac', 'windows'],
  });
  const config = readFileSync(join(dir, 'bake.config.ts'), 'utf8');
  for (const [file, logo] of [
    ['icon.png', 'ios/AppIcon.appiconset/AppIcon-1024.png'],
    ['icon.icns', 'macos/AppIcon.icns'],
    ['icon.ico', 'web/favicon.ico'],
  ]) {
    assert.ok(files.includes('assets/' + file));
    assert.ok(config.includes("icon: './assets/" + file + "'"));
    assert.deepEqual(
      readFileSync(join(dir, 'assets', file)),
      readFileSync(join(import.meta.dirname, '../../../docs/logo', logo)),
    );
  }
  assert.match(readFileSync(join(dir, 'ios/App/App.swift'), 'utf8'), /rootView.ignoresSafeArea = true/);
  assert.match(
    readFileSync(join(dir, 'android/app/src/main/kotlin/MainActivity.kt'), 'utf8'),
    /ignoresSafeArea = true/,
  );
});
