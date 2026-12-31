import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePrimitives } from '../src/migrate-primitives.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { chromium } = createRequire(resolve(repoRoot, 'tests/e2e/package.json'))('playwright');
const octanePrimitivesCss = readFileSync(resolve(repoRoot, 'packages/octane/src/primitives.css'), 'utf8');

const TAILWIND_PREFLIGHT_AND_UTILS = `
*, ::before, ::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border-width: 0;
  border-style: solid;
  border-color: #d4d4d4;
}
h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
button, input { font: inherit; color: inherit; background-color: transparent; appearance: none; }
button { padding: 0; }
.flex { display: flex; }
.inline-flex { display: inline-flex; }
.flex-row { flex-direction: row; }
.flex-col { flex-direction: column; }
.w-fit { width: fit-content; }
.self-start { align-self: flex-start; }
.items-center { align-items: center; }
.justify-center { justify-content: center; }
.text-center { text-align: center; }
.gap-2 { gap: 8px; }
.px-3 { padding-left: 12px; padding-right: 12px; }
.py-1 { padding-top: 4px; padding-bottom: 4px; }
.w-40 { width: 160px; }
.border { border-width: 1px; }
.text-sm { font-size: 14px; line-height: 20px; }
.font-normal { font-weight: 400; }
.font-bold { font-weight: 700; }
.hidden { display: none; }
.box-content { box-sizing: content-box; }
.grid { display: grid; grid-template-columns: 200px; grid-auto-rows: 60px; }
@media (min-width: 600px) {
  .lg\\:flex { display: flex; }
  .lg\\:flex-row { flex-direction: row; }
}
`;

const TRICKY_CSS_SNIPPETS = [
  '',
  '@media (min-width: 500px) { .row { display: flex; } }',
  '.row { display: flex; } @media (max-width: 500px) { .row { flex-direction: column; } }',
  '@supports (display: flex) { .row { display: flex; } }',
  ':is(.row) { display: flex; }',
  '[data-row] { display: flex; }',
  '.wrap > div { display: flex; }',
  '.x { .y { display: flex; } }',
  '.row { display: flex !important; } .row { display: block; }',
  '.row { @apply flex; }',
  '.row { display: var(--d); }',
  '.row { all: unset; }',
  '.row { display: flex; }',
  '@media (min-width: 500px) { button { padding: 12px; } }',
];

function jsxToHtml(jsx: string, migrated: boolean): string {
  let html = jsx
    .replaceAll('className=', 'class=')
    .replaceAll('onClick={go}', '')
    .replaceAll('onPress={go}', '')
    .replace(/accessibilityRole="[^"]*"/g, '')
    .replace(/aria-level=\{\d+\}/g, '')
    .replace(/style=\{\{\s*([^}]+)\s*\}\}/g, (_, body: string) => {
      const css = body
        .split(',')
        .map((pair) => pair.trim())
        .filter(Boolean)
        .map((pair) => {
          const idx = pair.indexOf(':');
          const key = pair
            .slice(0, idx)
            .trim()
            .replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
          let val = pair.slice(idx + 1).trim();
          if (/^['"].*['"]$/.test(val)) val = val.slice(1, -1);
          else if (
            /^-?\d+(?:\.\d+)?$/.test(val) &&
            !['flex-shrink', 'flex-grow', 'z-index', 'opacity', 'font-weight'].includes(key)
          ) {
            val = val + 'px';
          }
          return `${key}: ${val}`;
        })
        .join('; ');
      return `style="${css}"`;
    });

  if (migrated) {
    html = html
      .replace(/<view(\s|>)/g, '<div data-bn-view=""$1')
      .replace(/<\/view>/g, '</div>')
      .replace(/<pressable(\s|>)/g, '<button data-bn-pressable=""$1')
      .replace(/<\/pressable>/g, '</button>')
      .replace(/<text(\s|>)/g, '<span data-bn-text=""$1')
      .replace(/<\/text>/g, '</span>');
    html = html.replace(/<button data-bn-pressable=""([^>]*)>/g, (full, attrs: string) => {
      if (/\bclass="/.test(attrs)) return full.replace(/\bclass="/, 'class="bake-pressable ');
      return `<button data-bn-pressable="" class="bake-pressable"${attrs}>`;
    });
  }
  return html;
}

type ChildKind = 'box-a' | 'box-b' | 'inline-pill' | 'button' | 'button-flex' | 'heading' | 'paragraph';

interface GeneratedCase {
  preflight: boolean;
  extraCss: string;
  wrapperTag: 'div' | 'section' | 'header' | 'nav';
  wrapperStyle:
    | { kind: 'tw'; cls: string }
    | { kind: 'inline'; style: string }
    | { kind: 'class'; cls: string; dataRow?: boolean; nestedWrap?: boolean };
  children: ChildKind[];
}

const caseArb: fc.Arbitrary<GeneratedCase> = fc.record({
  preflight: fc.boolean(),
  extraCss: fc.constantFrom(...TRICKY_CSS_SNIPPETS),
  wrapperTag: fc.constantFrom('div', 'section', 'header', 'nav'),
  wrapperStyle: fc.oneof(
    fc.record({
      kind: fc.constant('tw' as const),
      cls: fc.constantFrom(
        'flex gap-2 items-center',
        'flex flex-col gap-2',
        'flex flex-row gap-2',
        'inline-flex gap-2 items-center',
        'grid gap-2',
        'hidden flex-col gap-2 lg:flex',
        'flex flex-col gap-2 lg:flex-row',
        '[display:flex]',
        'group-hover:flex',
        'tw:flex',
      ),
    }),
    fc.record({
      kind: fc.constant('inline' as const),
      style: fc.constantFrom(
        "{ display: 'flex', gap: 8 }",
        "{ display: 'flex', flexDirection: 'column', gap: 4 }",
        "{ display: 'inline-flex', gap: 6 }",
        '{ padding: 8 }',
      ),
    }),
    fc.record({
      kind: fc.constant('class' as const),
      cls: fc.constantFrom('row', 'wrap', 'y'),
      dataRow: fc.boolean(),
      nestedWrap: fc.boolean(),
    }),
  ),
  children: fc.array(
    fc.constantFrom<ChildKind>('box-a', 'box-b', 'inline-pill', 'button', 'button-flex', 'heading', 'paragraph'),
    { minLength: 1, maxLength: 3 },
  ),
});

const BAKE_CONTROLS_BASELINE = `
:where(button:not(.bake-pressable)) {
  font-size: 0.875em;
  padding: 4px 12px;
  border: 1px solid rgba(127, 127, 127, 0.32);
  border-radius: 6px;
  background-color: rgba(127, 127, 127, 0.16);
}
`;

function buildCase(c: GeneratedCase): { source: string; css: string; beforeOnlyCss: string } {
  const usesTailwind = c.preflight || c.wrapperStyle.kind === 'tw';
  const cssParts: string[] = [];
  if (usesTailwind) cssParts.push(TAILWIND_PREFLIGHT_AND_UTILS);
  else cssParts.push('body { margin: 0; font-family: sans-serif; font-size: 16px; }');
  if (c.extraCss) cssParts.push(c.extraCss);
  const css = cssParts.join('\n');
  const beforeOnlyCss = usesTailwind ? '' : BAKE_CONTROLS_BASELINE;

  const childMarkup = c.children
    .map((kind, i) => {
      const id = `c${i}`;
      switch (kind) {
        case 'box-a':
          return `<div data-mid="${id}" style={{ width: 60, height: 24 }}>A${i}</div>`;
        case 'box-b':
          return `<div data-mid="${id}" style={{ width: 48, height: 20 }}>B${i}</div>`;
        case 'inline-pill':
          return usesTailwind
            ? `<span data-mid="${id}" className="inline-flex items-center px-3 py-1">Tag${i}</span>`
            : `<div data-mid="${id}" style={{ display: 'inline-flex', gap: 4 }}>Tag${i}</div>`;
        case 'button':
          return usesTailwind
            ? `<button data-mid="${id}" type="button" className="px-3 py-1 border" onClick={go}>Go${i}</button>`
            : `<button data-mid="${id}" type="button" onClick={go}>Go${i}</button>`;
        case 'button-flex':
          return usesTailwind
            ? `<button data-mid="${id}" type="button" className="inline-flex items-center gap-2 px-3 py-1" onClick={go}>Act${i}</button>`
            : `<button data-mid="${id}" type="button" style={{ display: 'inline-flex', gap: 4 }} onClick={go}>Act${i}</button>`;
        case 'heading':
          return `<h2 data-mid="${id}">Head${i}</h2>`;
        case 'paragraph':
          return `<p data-mid="${id}">Copy${i}</p>`;
      }
    })
    .join('');

  let inner: string;
  if (c.wrapperStyle.kind === 'tw') {
    inner = `<${c.wrapperTag} data-mid="root" className="${c.wrapperStyle.cls}">${childMarkup}</${c.wrapperTag}>`;
  } else if (c.wrapperStyle.kind === 'inline') {
    inner = `<${c.wrapperTag} data-mid="root" style={${c.wrapperStyle.style}}>${childMarkup}</${c.wrapperTag}>`;
  } else {
    const attr = c.wrapperStyle.dataRow ? ' data-row' : '';
    const el = `<${c.wrapperTag} data-mid="root" className="${c.wrapperStyle.cls}"${attr}>${childMarkup}</${c.wrapperTag}>`;
    inner = c.wrapperStyle.nestedWrap
      ? `<div data-mid="outer" className="x"><div data-mid="mid" className="wrap">${el}</div></div>`
      : el;
  }

  // Wrap non-preflight trees inside a flex column host so block margin-collapsing of unstyled <div>
  // isn't conflated with element defaults when comparing h2/p children.
  const source = usesTailwind
    ? inner
    : `<div data-mid="frame" style={{ display: 'flex', flexDirection: 'column' }}>${inner}</div>`;

  return { source, css, beforeOnlyCss };
}

let browser: any;
let page: any;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
});

afterAll(async () => {
  await browser?.close();
});

async function measureAt(viewportWidth: number, css: string, html: string) {
  await page.setViewportSize({ width: viewportWidth, height: 600 });
  // The defaults come before the stylesheets of the app, as in every build (`writeEntry`).
  await page.setContent(
    `<!doctype html><html><head><style>${octanePrimitivesCss}\n[data-bn-text] { display: block; }\n${css}</style></head><body style="margin:0;padding:16px;font-family:sans-serif;font-size:16px">${html}</body></html>`,
  );
  return page.evaluate(() => {
    const out: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const el of document.querySelectorAll('[data-mid]')) {
      const r = el.getBoundingClientRect();
      out[el.getAttribute('data-mid')!] = { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return out;
  });
}

test('property law: every migrated tree matches Chromium layout within 0.5 px at narrow and wide viewports or reports uncertain elements', async () => {
  let casesChecked = 0;
  let totalConverted = 0;
  let totalFlagged = 0;
  let maxObservedDelta = 0;

  await fc.assert(
    fc.asyncProperty(caseArb, async (generated) => {
      const { source, css, beforeOnlyCss } = buildCase(generated);
      const result = migratePrimitives('Prop.tsx', source, undefined, { contextCss: css });
      casesChecked++;
      totalConverted += result.converted;
      totalFlagged += result.flags.length;

      if (result.converted === 0) {
        expect(result.flags.length).toBeGreaterThan(0);
        return;
      }

      const beforeHtml = jsxToHtml(source, false);
      const afterHtml = jsxToHtml(result.code, true);

      for (const width of [400, 800]) {
        const beforeBoxes = await measureAt(width, beforeOnlyCss + '\n' + css, beforeHtml);
        const afterBoxes = await measureAt(width, beforeOnlyCss + '\n' + css, afterHtml);
        for (const id of Object.keys(beforeBoxes)) {
          const b = beforeBoxes[id];
          const a = afterBoxes[id];
          const delta = Math.max(
            Math.abs(b.x - a.x),
            Math.abs(b.y - a.y),
            Math.abs(b.width - a.width),
            Math.abs(b.height - a.height),
          );
          maxObservedDelta = Math.max(maxObservedDelta, delta);
          expect(
            delta,
            `viewport=${width}px box=${id} delta=${delta.toFixed(3)}px\nsource=${source}\ncss=${generated.extraCss}\nafter=${result.code}\nbefore=${JSON.stringify(b)}\nafter=${JSON.stringify(a)}`,
          ).toBeLessThanOrEqual(0.5);
        }
      }
    }),
    { seed: 20261222, numRuns: 100 },
  );

  expect(casesChecked).toBe(100);
  expect(totalConverted).toBeGreaterThan(0);
  expect(totalFlagged).toBeGreaterThan(0);
  expect(maxObservedDelta).toBeLessThanOrEqual(0.5);
});
