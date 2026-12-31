// Native reads `touch-action`. In a block that only the web build keeps, the rule is lost there and
// the page's scroll takes a drag that the web page leaves to the element.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ONLY = /@supports\s+not\s*\(\s*-bake-native\s*:\s*true\s*\)\s*\{/g;

function webOnlyBlocks(source: string): string[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(WEB_ONLY)].map((match) => {
    const from = match.index + match[0].length;
    let end = from;
    for (let depth = 1; depth > 0 && end < css.length; end++) {
      if (css[end] === '{') depth++;
      else if (css[end] === '}') depth--;
    }
    return css.slice(from, end - 1);
  });
}

test('a web-only block is read to its own end', () => {
  const css = '@supports not (-bake-native: true) { .a { color: red; } /* } */ .b { x: y; } } .c { z: w; }';
  assert.deepEqual(
    webOnlyBlocks(css).map((block) => block.replace(/\s+/g, ' ').trim()),
    ['.a { color: red; } .b { x: y; }'],
  );
});

test('no example keeps touch-action from native', () => {
  const files = globSync('examples/*/src/**/*.css', { cwd: repo });
  assert.ok(files.length > 5, `only ${files.length} stylesheets found`);
  const lost = files.filter((file) =>
    webOnlyBlocks(readFileSync(path.join(repo, file), 'utf8')).some((block) => block.includes('touch-action')),
  );
  assert.deepEqual(lost, []);
});
