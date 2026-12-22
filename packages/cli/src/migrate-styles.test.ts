import { parseSync } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import {
  analyzeElementStyles,
  parseCssContext,
  planDefaultStyleEdits,
  resolveTailwindToken,
} from './migrate-styles.ts';

function firstElement(source: string) {
  const { program } = parseSync('Card.tsx', source);
  let found: any = null;
  function walk(node: any) {
    if (!node || typeof node !== 'object' || found) return;
    if (node.type === 'JSXElement') {
      found = node;
      return;
    }
    for (const child of Object.values(node)) walk(child);
  }
  walk(program);
  return found;
}

function applyEdits(source: string, edits: { start: number; end: number; text: string }[]) {
  let cursor = 0;
  const out: string[] = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    out.push(source.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  return out.join('') + source.slice(cursor);
}

test('detects Tailwind Preflight imports vs utilities-only stylesheets', () => {
  expect(parseCssContext('@import "tailwindcss";').preflight).toBe(true);
  expect(parseCssContext("@import 'tailwindcss/preflight.css';").preflight).toBe(true);
  expect(parseCssContext('@tailwind base;\n@tailwind utilities;').preflight).toBe(true);

  const utilitiesOnly = parseCssContext(
    "@import 'tailwindcss/theme.css' layer(theme);\n@import 'tailwindcss/utilities.css' layer(utilities);",
  );
  expect(utilitiesOnly.preflight).toBe(false);
  expect(utilitiesOnly.hasTailwind).toBe(true);
});

test('detects compiled base resets inside @layer base and top-level rules', () => {
  const shadcnCss = `
    @layer base {
      *, ::before, ::after {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
        border-width: 0;
        border-style: solid;
      }
      button, input {
        font: inherit;
        color: inherit;
        background-color: transparent;
        appearance: none;
      }
      button { padding: 0; cursor: pointer; }
    }
  `;
  const ctx = parseCssContext(shadcnCss);
  expect(ctx.preflight).toBe(false);
  expect(ctx.buttonChromeReset).toBe(true);
  expect(ctx.paragraphReset).toBe(true);
  expect(ctx.headingReset).toBe(false);

  const fullCompiled = shadcnCss + '\nh1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }';
  expect(parseCssContext(fullCompiled).preflight).toBe(true);
});

test('resolves Tailwind utility tokens for display, direction, sizing, spacing and alignment', () => {
  expect(resolveTailwindToken('flex')).toMatchObject({ display: 'flex', isTailwind: true });
  expect(resolveTailwindToken('inline-flex')).toMatchObject({ display: 'inline-flex', isTailwind: true });
  expect(resolveTailwindToken('flex-col')).toMatchObject({ authored: ['flexDirection'], isTailwind: true });
  expect(resolveTailwindToken('lg:flex')).toMatchObject({ responsiveFlexVariant: 'flex', isTailwind: true });
  expect(resolveTailwindToken('[display:flex]').uncertainReason).toMatch(/arbitrary CSS property/);
  expect(resolveTailwindToken('group-hover:flex').uncertainReason).toMatch(/conditional flex/);
  expect(resolveTailwindToken('tw:flex', 'tw').uncertainReason).toMatch(/prefixed Tailwind/);
  expect(resolveTailwindToken('w-fit')).toMatchObject({ authored: ['width'], isTailwind: true });
  expect(resolveTailwindToken('self-start')).toMatchObject({ authored: ['alignSelf'], isTailwind: true });
  expect(resolveTailwindToken('items-center')).toMatchObject({
    authored: ['alignItems'],
    alignItems: 'center',
    isTailwind: true,
  });
  expect(resolveTailwindToken('px-3')).toMatchObject({ authored: ['paddingHorizontal'], isTailwind: true });
  expect(resolveTailwindToken('my-2')).toMatchObject({ authored: ['marginVertical'], isTailwind: true });
  expect(resolveTailwindToken('shrink-0')).toMatchObject({ authored: ['flexShrink'], isTailwind: true });
  expect(resolveTailwindToken('relative')).toMatchObject({ authored: ['position'], isTailwind: true });
  expect(resolveTailwindToken('content-start')).toMatchObject({ authored: ['alignContent'], isTailwind: true });
});

test('flags dynamic classes, style spreads, dynamic style values, and contextual flex selectors', () => {
  const emptyCss = parseCssContext();

  expect(
    analyzeElementStyles(firstElement('<div className={cls} />'), 'div', 'view', emptyCss, 'unknown'),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('dynamic class'),
  });
  expect(
    analyzeElementStyles(
      firstElement('<div className={cn("flex", props.class)} />'),
      'div',
      'view',
      emptyCss,
      'unknown',
    ),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('dynamic class'),
  });
  expect(analyzeElementStyles(firstElement('<div style={s} />'), 'div', 'view', emptyCss, 'unknown')).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('dynamic style'),
  });
  expect(
    analyzeElementStyles(firstElement('<div style={{ ...base, gap: 4 }} />'), 'div', 'view', emptyCss, 'unknown'),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('style spread'),
  });
  expect(
    analyzeElementStyles(firstElement('<div style={{ display: mode }} />'), 'div', 'view', emptyCss, 'unknown'),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('dynamic display'),
  });

  // Unrelated dynamic style value (color) on a div does not affect layout defaults.
  expect(
    analyzeElementStyles(firstElement('<div style={{ color: activeColor }} />'), 'div', 'view', emptyCss, 'unknown'),
  ).toMatchObject({
    uncertain: false,
    uniformDefaults: {},
  });

  const contextualCss = parseCssContext('.toolbar .row { display: flex; }');
  expect(
    analyzeElementStyles(firstElement('<div className="row" />'), 'div', 'view', contextualCss, 'unknown'),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('complex CSS selector'),
  });

  const twCss = parseCssContext('@import "tailwindcss";');
  expect(
    analyzeElementStyles(firstElement('<div className="mystery-row" />'), 'div', 'view', twCss, 'unknown'),
  ).toMatchObject({
    uncertain: true,
    reason: expect.stringContaining('unknown class'),
  });
});

test('plans Tailwind and inline style edits without overwriting authored properties', () => {
  const twCss = parseCssContext('@import "tailwindcss";');

  const flexSource = '<div className="flex items-center gap-2" />';
  const flexNode = firstElement(flexSource);
  const flexAnalysis = analyzeElementStyles(flexNode, 'div', 'view', twCss, 'stretch-column');
  expect(flexAnalysis.uncertain).toBe(false);
  if (!flexAnalysis.uncertain) {
    const edits = planDefaultStyleEdits(flexSource, flexNode, flexAnalysis, new Set());
    expect(applyEdits(flexSource, edits)).toBe('<div className="flex flex-row items-center gap-2" />');
  }

  const inlineFlexSource = '<div className="inline-flex items-center" />';
  const inlineFlexNode = firstElement(inlineFlexSource);
  const inlineFlexStretch = analyzeElementStyles(inlineFlexNode, 'div', 'view', twCss, 'stretch-column');
  expect(inlineFlexStretch.uncertain).toBe(false);
  if (!inlineFlexStretch.uncertain) {
    const edits = planDefaultStyleEdits(inlineFlexSource, inlineFlexNode, inlineFlexStretch, new Set());
    expect(applyEdits(inlineFlexSource, edits)).toBe(
      '<div className="inline-flex flex-row self-start items-center" />',
    );
  }

  const inlineStyleSource = "<div style={{ display: 'flex', gap: 8 }} />";
  const inlineStyleNode = firstElement(inlineStyleSource);
  const inlineStyleAnalysis = analyzeElementStyles(inlineStyleNode, 'div', 'view', parseCssContext(), 'unknown');
  expect(inlineStyleAnalysis.uncertain).toBe(false);
  if (!inlineStyleAnalysis.uncertain) {
    const edits = planDefaultStyleEdits(inlineStyleSource, inlineStyleNode, inlineStyleAnalysis, new Set());
    expect(applyEdits(inlineStyleSource, edits)).toBe(
      "<div style={{ flexDirection: 'row', display: 'flex', gap: 8 }} />",
    );
  }
});
