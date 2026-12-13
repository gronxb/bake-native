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
      for (const skill of ['bakenative-app', 'bakenative-native']) {
        const path = `.agents/skills/${skill}/SKILL.md`;
        assert.ok(files.includes(path));
        assert.ok(instructions.includes(path));
        const body = readFileSync(join(dir, path), 'utf8');
        assert.ok(body.split(/\r?\n/).includes(`name: ${skill}`));
        if (skill === 'bakenative-app') assert.ok(body.includes('src/App' + extension + '`'));
      }
      assert.ok(files.includes('src/App' + extension));
      assert.ok(files.includes('src/styles.css'));
      assert.ok(files.filter((file) => /\.tsr?x$/.test(file)).every((file) => file.endsWith(extension)));
      assert.equal(files.includes('components.json'), renderer === 'react' && template === 'shadcn');
      assert.ok(!files.some((file) => /^(android|ios|macos|windows)\//.test(file)));
    });
  }
}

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
  assert.throws(() => templateValues({ name, template: 'tabs', theme: 'blue' }), /--theme/);
});
