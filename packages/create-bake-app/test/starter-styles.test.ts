// CSS that shadcn and Tailwind document (`@layer base { … }`), pasted at the end of a shadcn starter's
// stylesheet, must decide on the web. Tailwind optimizes production builds with Lightning CSS, which joins
// blocks of the same layer across a conditional block between them: with the starter's conditional preflight
// in `base`, a pasted rule moved in front of the preflight, which then reset it, in production only.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { createApp } from '../src/create.ts';
import { RENDERERS } from '../src/templates.ts';

// The shadcn example installs Tailwind; no package of the repository depends on it.
const example = realpathSync(resolve(import.meta.dirname, '../../../examples/react-shadcn-base'));
const fromExample = createRequire(join(example, 'package.json'));
const tailwind = fromExample('@tailwindcss/postcss');
const postcss = createRequire(fromExample.resolve('@tailwindcss/postcss'))('postcss');

const PASTED = `
@layer base {
  * { border-color: red; }
  html { line-height: 7; }
}
`;

/** The web value of `property` that the rules for `selector` set: the last layer wins, and in it the last
 *  rule. All rules here have one selector of the same specificity, and only `border` is a shorthand. */
function webValue(css: string, selector: string, property: string): string | undefined {
  const layers: string[] = [];
  let won: { rank: number; value: string } | undefined;
  const visit = (nodes: any[], layer: string | null) => {
    for (const node of nodes) {
      if (node.type === 'atrule' && node.name === 'layer') {
        const names = node.params.split(',').map((name: string) => name.trim());
        for (const name of names) if (!layers.includes(name)) layers.push(name);
        if (node.nodes) visit(node.nodes, names[0]);
      } else if (node.type === 'atrule' && node.name === 'supports') visit(node.nodes, layer);
      else if (node.type === 'rule' && node.selectors.includes(selector))
        node.walkDecls((decl: any) => {
          const value = decl.prop === property ? decl.value : property === `${decl.prop}-color` ? 'currentcolor' : null;
          const rank = layer === null ? Infinity : layers.indexOf(layer);
          if (value !== null && (!won || rank >= won.rank)) won = { rank, value };
        });
    }
  };
  visit(postcss.parse(css).nodes, null);
  return won?.value;
}

for (const renderer of RENDERERS)
  for (const optimize of [true, false])
    test(`${renderer}-shadcn: pasted base rules win on the web, ${optimize ? 'production' : 'development'}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'bake-starter-styles-'));
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
      createApp({ dir, name: 'sample', renderer, template: 'shadcn', targets: ['web'] });
      const starter = readFileSync(join(dir, 'src/styles.css'), 'utf8');
      const build = async (css: string) => {
        const from = join(example, 'src', `starter-${renderer}-${optimize}-${css.length}.css`);
        return (await postcss([tailwind({ optimize })]).process(css, { from })).css as string;
      };
      const [own, pasted] = [await build(starter), await build(starter + PASTED)];
      assert.equal(webValue(own, '*', 'border-color'), 'var(--border)');
      assert.equal(webValue(pasted, '*', 'border-color'), 'red');
      assert.equal(webValue(pasted, 'html', 'line-height'), '7');
    });
