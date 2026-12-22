import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const CONTROLS_CSS = readFileSync(new URL('./controls.css', import.meta.url), 'utf8');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function unwrapWebSupports(css: string): string {
  const clean = stripComments(css).trim();
  const m = /^@supports\s+not\s*\(-bake-native:\s*true\)\s*\{([\s\S]*)\}$/.exec(clean);
  assert.ok(m, 'controls.css must keep all rules inside @supports not (-bake-native: true)');
  return m[1];
}

interface CssRule {
  selector: string;
  decls: Map<string, string>;
  media: string | null;
}

function parseRules(css: string, media: string | null = null): CssRule[] {
  const rules: CssRule[] = [];
  let i = 0;
  const len = css.length;
  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++;
    if (i >= len) break;
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < len && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const body = css.slice(open + 1, j - 1);
    if (prelude.startsWith('@media')) {
      rules.push(...parseRules(body, prelude));
    } else if (!prelude.startsWith('@')) {
      const decls = new Map<string, string>();
      for (const item of body.split(';')) {
        const trimmed = item.trim();
        if (!trimmed) continue;
        const colon = trimmed.indexOf(':');
        if (colon < 0) continue;
        decls.set(
          trimmed.slice(0, colon).trim(),
          trimmed
            .slice(colon + 1)
            .trim()
            .replace(/\s+/g, ' '),
        );
      }
      for (const selector of prelude.split(',')) {
        rules.push({ selector: selector.trim(), decls, media });
      }
    }
    i = j;
  }
  return rules;
}

/**
 * Computes CSS Selectors Level 4 specificity `[id, class/attr/pseudo-class, type/pseudo-element]`
 * for a simple compound selector (respecting `:where(...)` as zero specificity).
 */
function specificity(selector: string): [number, number, number] {
  // Strip `:where(...)` balanced groups because everything inside `:where()` contributes (0, 0, 0).
  let out = '';
  for (let i = 0; i < selector.length;) {
    if (selector.startsWith(':where(', i)) {
      let depth = 1;
      i += ':where('.length;
      while (i < selector.length && depth > 0) {
        if (selector[i] === '(') depth++;
        else if (selector[i] === ')') depth--;
        i++;
      }
    } else {
      out += selector[i++];
    }
  }
  let a = 0;
  let b = 0;
  let c = 0;
  // Count IDs, classes, attribute selectors, pseudo-elements, pseudo-classes, and type selectors.
  out = out.replace(/::[a-zA-Z-]+/g, () => {
    c++;
    return ' ';
  });
  out = out.replace(/#[a-zA-Z_-][\w-]*/g, () => {
    a++;
    return ' ';
  });
  out = out.replace(/\[[^\]]+\]/g, () => {
    b++;
    return ' ';
  });
  out = out.replace(/\.[a-zA-Z_-][\w-]*/g, () => {
    b++;
    return ' ';
  });
  out = out.replace(/:[a-zA-Z-]+(?:\([^)]*\))?/g, () => {
    b++;
    return ' ';
  });
  for (const token of out.split(/[\s>+~]+/).filter(Boolean)) {
    if (token !== '*') c++;
  }
  return [a, b, c];
}

function compareSpecificity(x: [number, number, number], y: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}

test('Web Switch baseline rules live inside @supports not (-bake-native: true) with exact 51x31 box and states', () => {
  const webCss = unwrapWebSupports(CONTROLS_CSS);
  const rules = parseRules(webCss);
  const bySelector = (selector: string, media: string | null = null) =>
    rules.find((r) => r.selector === selector && r.media === media);

  const base = bySelector(":where(input[type='checkbox'][role='switch']:not(.native))");
  assert.ok(base, 'base switch track rule exists');
  assert.equal(base.decls.get('appearance'), 'none');
  assert.equal(base.decls.get('-webkit-appearance'), 'none');
  assert.equal(base.decls.get('box-sizing'), 'border-box');
  assert.equal(base.decls.get('width'), '51px');
  assert.equal(base.decls.get('height'), '31px');
  assert.equal(base.decls.get('margin'), '0');
  assert.equal(base.decls.get('padding'), '0');
  assert.equal(base.decls.get('border'), '0');
  assert.equal(base.decls.get('border-radius'), '9999px');
  assert.equal(base.decls.get('flex-shrink'), '0');
  assert.equal(base.decls.get('position'), 'relative');
  assert.ok(base.decls.get('background-color'), 'unchecked track has a background color');

  const thumb = bySelector(":where(input[type='checkbox'][role='switch']:not(.native))::before");
  assert.ok(thumb, 'switch thumb ::before rule exists');
  assert.equal(thumb.decls.get('content'), "''");
  assert.equal(thumb.decls.get('position'), 'absolute');
  assert.equal(thumb.decls.get('top'), '2px');
  assert.equal(thumb.decls.get('inset-inline-start'), '2px');
  assert.equal(thumb.decls.get('height'), 'calc(100% - 4px)');
  assert.equal(thumb.decls.get('aspect-ratio'), '1');
  assert.equal(thumb.decls.get('border-radius'), '9999px');
  assert.equal(thumb.decls.get('background-color'), '#ffffff');

  const checked = bySelector(":where(input[type='checkbox'][role='switch']:not(.native):checked)");
  assert.ok(checked, 'checked track rule exists');
  assert.equal(checked.decls.get('background-color'), '#34c759');

  const checkedThumb = bySelector(":where(input[type='checkbox'][role='switch']:not(.native):checked)::before");
  assert.ok(checkedThumb, 'checked thumb rule exists');
  assert.equal(checkedThumb.decls.get('inset-inline-start'), 'calc(100% - 2px)');
  assert.equal(checkedThumb.decls.get('transform'), 'translateX(-100%)');

  const checkedThumbRtl = bySelector(
    ":where(input[type='checkbox'][role='switch']:not(.native):dir(rtl):checked)::before",
  );
  assert.ok(checkedThumbRtl, 'RTL checked thumb rule exists');
  assert.equal(checkedThumbRtl.decls.get('transform'), 'translateX(100%)');

  const disabled = bySelector(":where(input[type='checkbox'][role='switch']:not(.native):disabled)");
  assert.ok(disabled, 'disabled switch rule exists');
  assert.equal(disabled.decls.get('opacity'), '0.4');
  assert.equal(disabled.decls.get('cursor'), 'not-allowed');

  const focusVisible = bySelector(":where(input[type='checkbox'][role='switch']:not(.native):focus-visible)");
  assert.ok(focusVisible, 'focus-visible switch rule exists');
  assert.match(focusVisible.decls.get('outline') ?? '', /solid/);
  assert.equal(focusVisible.decls.get('outline-offset'), '2px');

  const reducedTrack = bySelector(
    ":where(input[type='checkbox'][role='switch']:not(.native))",
    '@media (prefers-reduced-motion: reduce)',
  );
  const reducedThumb = bySelector(
    ":where(input[type='checkbox'][role='switch']:not(.native))::before",
    '@media (prefers-reduced-motion: reduce)',
  );
  assert.equal(reducedTrack?.decls.get('transition'), 'none');
  assert.equal(reducedThumb?.decls.get('transition'), 'none');
});

test('every Web Switch rule stays at zero specificity so any author selector wins', () => {
  const webCss = unwrapWebSupports(CONTROLS_CSS);
  const switchRules = parseRules(webCss).filter((r) => r.selector.includes("[role='switch']"));
  assert.ok(
    switchRules.length >= 6,
    'expected track, thumb, checked, disabled, focus-visible, and reduced-motion rules',
  );

  const authorElement = specificity('input');
  const authorClass = specificity('.author-switch');
  const authorAttr = specificity("[role='switch']");
  const authorThumb = specificity('.author-switch::before');

  for (const rule of switchRules) {
    const spec = specificity(rule.selector);
    if (rule.selector.endsWith('::before')) {
      assert.deepEqual(spec, [0, 0, 1], `${rule.selector} thumb pseudo-element stays at minimal (0,0,1)`);
      assert.ok(compareSpecificity(authorThumb, spec) > 0, `.author-switch::before beats ${rule.selector}`);
    } else {
      assert.deepEqual(spec, [0, 0, 0], `${rule.selector} must stay at exact (0,0,0) specificity`);
      assert.ok(compareSpecificity(authorElement, spec) > 0, `bare input beats ${rule.selector}`);
      assert.ok(compareSpecificity(authorClass, spec) > 0, `.author-switch beats ${rule.selector}`);
      assert.ok(compareSpecificity(authorAttr, spec) > 0, `[role='switch'] beats ${rule.selector}`);
    }
  }
});

test('Web Switch selector scopes strictly to input[type=checkbox][role=switch]:not(.native)', () => {
  const webCss = unwrapWebSupports(CONTROLS_CSS);
  const switchRules = parseRules(webCss).filter((r) => r.selector.includes("[role='switch']"));
  for (const rule of switchRules) {
    assert.match(
      rule.selector,
      /^:where\(input\[type='checkbox'\]\[role='switch'\]:not\(\.native\)(?::dir\(rtl\))?(?::(?:checked|disabled|focus-visible))?\)(?:::before)?$/,
      `unexpected switch selector shape: ${rule.selector}`,
    );
  }
});

test('Slider baseline rules stay at zero specificity on both Web and Native so author class/style override 160px', () => {
  const clean = stripComments(CONTROLS_CSS);
  const splitAt = clean.indexOf('@supports (-bake-native: true)');
  assert.ok(splitAt > 0, 'controls.css has both web and native @supports blocks');
  const webBlock = clean.slice(clean.indexOf('{') + 1, clean.lastIndexOf('}', splitAt));
  const nativeOpen = clean.indexOf('{', splitAt);
  const nativeBlock = clean.slice(nativeOpen + 1, clean.lastIndexOf('}'));

  const authorClass = specificity('.custom-slider');
  for (const [label, block] of [
    ['web', webBlock],
    ['native', nativeBlock],
  ] as const) {
    const sliderRules = parseRules(block).filter((r) => r.selector.includes('.bake-ui-slider'));
    assert.ok(sliderRules.length >= 5, `${label} block defines slider track/fill/thumb/disabled rules`);
    const base = sliderRules.find((r) => r.selector === ':where(.bake-ui-slider)');
    assert.ok(base, `${label} block wraps .bake-ui-slider in :where(...)`);
    assert.equal(base.decls.get('width'), '160px');
    for (const rule of sliderRules) {
      const spec = specificity(rule.selector);
      assert.deepEqual(spec, [0, 0, 0], `${label} ${rule.selector} must stay at (0,0,0) specificity`);
      assert.ok(compareSpecificity(authorClass, spec) > 0, `.custom-slider beats ${label} ${rule.selector}`);
    }
  }
});
