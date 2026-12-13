import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { createApp, templateValues, type BakeTemplate } from '../src/create.ts';
import { RENDERERS, TEMPLATES, templateName } from '../src/templates.ts';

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
      if (template === 'blank') {
        const app = readFileSync(join(dir, 'src/App' + extension), 'utf8');
        assert.match(app, /<View\b[^>]*>[\s\S]*<div\b[^>]*>Hello World<\/div>/);
        assert.ok(app.includes('src/App' + extension));
        assert.ok(app.includes('AGENTS.md'));
        assert.ok(app.includes('Increment') && app.includes('Reset'));
        // Replacing App must leave no starter components or styling on the new screen.
        assert.deepEqual(files.filter((file) => file.startsWith('src/')).sort(), [
          'src/App' + extension,
          'src/styles.css',
        ]);
        const styles = readFileSync(join(dir, 'src/styles.css'), 'utf8');
        assert.doesNotMatch(styles, /@keyframes|\.[a-zA-Z_-]|\b(?:button|svg|span|div)\b/);
        assert.ok(app.includes('https://bake-native.com/docs/quick-start'));
        assert.ok(app.includes('https://bake-native.com/demo/'));
      }
      assert.ok(files.includes('src/styles.css'));
      const { dependencies } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const routers = Object.keys(dependencies).filter((name) => name.endsWith('-router'));
      assert.deepEqual(routers, template === 'router' ? ['@bake-native/' + renderer + '-router'] : []);
      if (template === 'router') {
        assert.match(dependencies['@bake-native/screens'], /^link:/);
        assert.ok(!files.includes('native/bake-native-screen/BakeNativeScreen.native.ts'));
        const app = readFileSync(join(dir, 'src/App' + extension), 'utf8');
        assert.equal(app.match(/<Header /g)?.length, 5);
        assert.match(app, /<RouterProvider/);
        const blank = join(dir, 'blank');
        createApp({ dir: blank, name: 'sample', renderer, template: 'blank', targets: ['web'] });
        assert.deepEqual(readFileSync(join(dir, 'src/styles.css')), readFileSync(join(blank, 'src/styles.css')));
        assert.ok(app.includes("router.push('/about/$name', { params: { name: APP } })"));
        assert.match(app, />\s*Go About\s*<\/button>/);
        assert.ok(app.includes("hideTabBarOn: ['/about/$name']"));
        assert.ok(app.includes("hideTabBarOn: ['/message']"));
        assert.ok(app.includes('route.params.name'));
        assert.ok(app.includes('Hello World') && app.includes('https://bake-native.com/demo/'));
        assert.match(app, />Back<\/button>/);
        assert.ok(app.includes('router.back()'));
        assert.doesNotMatch(app, /Increment|setCount/);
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
