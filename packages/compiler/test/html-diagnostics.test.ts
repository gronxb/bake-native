import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { parseSync, htmlSourceIssues, markupIssues, checkElement, SUPPORT } from '../src/index.ts';

const entries: [string, { instead: string; svg?: boolean }][] = Object.entries(SUPPORT.elements.unsupported);

describe('fail-closed element guidance', () => {
  test('leaves browser implementations, SVG and renderer aliases to the renderer', () => {
    expect(htmlSourceIssues('app.web.tsx', 'const x = <div/>')).toEqual([]);
    expect(htmlSourceIssues('app.tsrx', 'const x = <input/>', () => 'TextInput')).toEqual([]);
    expect(htmlSourceIssues('app.tsx', 'const x = <svg><image /></svg>')).toEqual([]);
  });

  test.each(entries)('<%s> has a stable rule and a usable one-line alternative', (tag, entry) => {
    expect(entry.instead).not.toMatch(/[\r\n]/);
    const example = entry.instead.match(/`([^`]+)`$/)?.[1];
    expect(example).toMatch(/^<(View|Text|Image|TextInput|Pressable|ActivityIndicator|Modal|WebView|CustomView|svg)\b/);
    expect(parseSync('sample.tsx', 'const sample = ' + example, { lang: 'tsx' }).errors).toEqual([]);
    if (!entry.svg && !tag.startsWith('bake-')) {
      const host = parseAst("universalComponent('native', '" + tag + "', {});");
      expect(markupIssues(host, 'android').issues).toMatchObject(checkElement(tag, [], [], 'android'));
      for (const file of ['page.tsx', 'page.jsx', 'page.tsrx']) {
        expect(htmlSourceIssues(file, 'const page = (\n  <' + tag + ' />);')).toEqual([
          { file, line: 2, column: 3, ...checkElement(tag, [], [], 'ios')[0] },
        ]);
      }
    }
    for (const target of ['web', 'ios', 'android', 'mac', 'windows']) {
      expect(checkElement(tag, [], [], target)).toEqual([
        {
          id: 'element-' + tag,
          subject: tag,
          message: expect.stringContaining(entry.instead),
        },
      ]);
    }
  });
});
