import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const CONTROLS_CSS = readFileSync(new URL('./controls.css', import.meta.url), 'utf8');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function splitControlSections(css: string): { shared: string; web: string; native: string } {
  const clean = stripComments(css).trim();
  const sharedParts: string[] = [];
  const webParts: string[] = [];
  const nativeParts: string[] = [];
  let i = 0;
  const len = clean.length;
  while (i < len) {
    while (i < len && /\s/.test(clean[i])) i++;
    if (i >= len) break;
    const open = clean.indexOf('{', i);
    assert.ok(open > i, 'expected CSS rule or @supports block');
    const prelude = clean.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < len && depth > 0) {
      if (clean[j] === '{') depth++;
      else if (clean[j] === '}') depth--;
      j++;
    }
    assert.equal(depth, 0, `unclosed block: ${prelude}`);
    const body = clean.slice(open + 1, j - 1);
    if (/^@supports\s+not\s*\(-bake-native:\s*true\)$/.test(prelude)) {
      webParts.push(body);
    } else if (/^@supports\s*\(-bake-native:\s*true\)$/.test(prelude)) {
      nativeParts.push(body);
    } else {
      sharedParts.push(clean.slice(i, j));
    }
    i = j;
  }
  assert.ok(webParts.length > 0, 'controls.css must include an @supports not (-bake-native: true) block');
  return {
    shared: sharedParts.join('\n'),
    web: webParts.join('\n'),
    native: nativeParts.join('\n'),
  };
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

test('Web Switch paint and states live inside @supports not (-bake-native: true)', () => {
  const rules = parseRules(splitControlSections(CONTROLS_CSS).web);
  const bySelector = (selector: string, media: string | null = null) =>
    rules.find((r) => r.selector === selector && r.media === media);

  const base = bySelector(':where(input[data-bake-switch]:not(.native))');
  assert.ok(base, 'base switch track rule exists');
  assert.equal(base.decls.get('appearance'), 'none');
  assert.equal(base.decls.get('-webkit-appearance'), 'none');
  assert.equal(base.decls.get('border'), '0');
  assert.equal(base.decls.get('border-radius'), '9999px');
  assert.equal(base.decls.get('position'), 'relative');
  assert.ok(base.decls.get('background-color'), 'unchecked track has a background color');

  const thumb = bySelector(':where(input[data-bake-switch]:not(.native))::before');
  assert.ok(thumb, 'switch thumb ::before rule exists');
  assert.equal(thumb.decls.get('content'), "''");
  assert.equal(thumb.decls.get('position'), 'absolute');
  assert.equal(thumb.decls.get('top'), '2px');
  assert.equal(thumb.decls.get('inset-inline-start'), '2px');
  assert.equal(thumb.decls.get('height'), 'calc(100% - 4px)');
  assert.equal(thumb.decls.get('aspect-ratio'), '1');
  assert.equal(thumb.decls.get('border-radius'), '9999px');
  assert.equal(thumb.decls.get('background-color'), '#ffffff');

  const checked = bySelector(':where(input[data-bake-switch]:not(.native):checked)');
  assert.ok(checked, 'checked track rule exists');
  assert.equal(checked.decls.get('background-color'), '#34c759');

  const checkedThumb = bySelector(':where(input[data-bake-switch]:not(.native):checked)::before');
  assert.ok(checkedThumb, 'checked thumb rule exists');
  assert.equal(checkedThumb.decls.get('inset-inline-start'), 'calc(100% - 2px)');
  assert.equal(checkedThumb.decls.get('transform'), 'translateX(-100%)');

  const checkedThumbRtl = bySelector(':where(input[data-bake-switch]:not(.native):dir(rtl):checked)::before');
  assert.ok(checkedThumbRtl, 'RTL checked thumb rule exists');
  assert.equal(checkedThumbRtl.decls.get('transform'), 'translateX(100%)');

  const disabled = bySelector(':where(input[data-bake-switch]:not(.native):disabled)');
  assert.ok(disabled, 'disabled switch rule exists');
  assert.equal(disabled.decls.get('opacity'), '0.4');
  assert.equal(disabled.decls.get('cursor'), 'not-allowed');

  const focusVisible = bySelector(':where(input[data-bake-switch]:not(.native):focus-visible)');
  assert.ok(focusVisible, 'focus-visible switch rule exists');
  assert.match(focusVisible.decls.get('outline') ?? '', /solid/);
  assert.equal(focusVisible.decls.get('outline-offset'), '2px');

  const reducedTrack = bySelector(
    ':where(input[data-bake-switch]:not(.native))',
    '@media (prefers-reduced-motion: reduce)',
  );
  const reducedThumb = bySelector(
    ':where(input[data-bake-switch]:not(.native))::before',
    '@media (prefers-reduced-motion: reduce)',
  );
  assert.equal(reducedTrack?.decls.get('transition'), 'none');
  assert.equal(reducedThumb?.decls.get('transition'), 'none');
});

test('every Switch rule stays at zero specificity so any author selector wins', () => {
  const { shared, web } = splitControlSections(CONTROLS_CSS);
  const switchRules = parseRules(shared + web).filter((r) => r.selector.includes('[data-bake-switch]'));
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

test('Switch selectors scope strictly to a Switch, never by its role', () => {
  const { shared, web } = splitControlSections(CONTROLS_CSS);
  const switchRules = parseRules(shared + web).filter((r) => r.selector.includes('[data-bake-switch]'));
  for (const rule of switchRules) {
    assert.match(
      rule.selector,
      /^:where\(input\[data-bake-switch\]:not\(\.native\)(?::dir\(rtl\))?(?:\[hidden\]|:(?:checked|disabled|focus-visible))?\)(?:::before)?$/,
      `unexpected switch selector shape: ${rule.selector}`,
    );
  }
});

test('Switch, range and slider geometry is shared by web and native, declared once', () => {
  const { shared, web, native } = splitControlSections(CONTROLS_CSS);
  assert.equal(native.trim(), '', 'no control needs a native-only rule');

  const boxes: Record<string, Record<string, string>> = {
    [':where(input[data-bake-switch]:not(.native))']: {
      'box-sizing': 'border-box',
      'flex-shrink': '0',
      margin: '0',
      padding: '0',
    },
    ':where(.bake-ui-range)': { flex: 'none', width: '160px', height: '28px', margin: '0' },
    ':where(.bake-ui-slider)': { position: 'relative', flex: 'none', width: '160px', height: '28px' },
  };
  const sharedRules = parseRules(shared);
  for (const [selector, decls] of Object.entries(boxes)) {
    const rules = sharedRules.filter((r) => r.selector === selector);
    assert.equal(rules.length, 1, `${selector} has one shared rule`);
    // Exact: a border here would turn off the native Switch's own appearance.
    assert.deepEqual(Object.fromEntries(rules[0].decls), decls);
  }

  // A platform draws its switch in its own size, so only the web's has one here.
  const switchSelector = ':where(input[data-bake-switch]:not(.native))';
  const webSwitch = parseRules(web).find((r) => r.selector === switchSelector);
  assert.deepEqual([webSwitch?.decls.get('width'), webSwitch?.decls.get('height')], ['51px', '31px']);

  // A web rule may add to a shared one, but never repeats one of its declarations.
  for (const rule of parseRules(web)) {
    const base = sharedRules.find((r) => r.selector === rule.selector && r.media === rule.media);
    for (const property of base?.decls.keys() ?? []) {
      assert.ok(!rule.decls.has(property), `${rule.selector} repeats ${property} on web`);
    }
  }
});

test('the placeholder color of a prop wins over a ::placeholder rule of the app, and applies only with the prop', () => {
  const rules = parseRules(splitControlSections(CONTROLS_CSS).web).filter((r) => r.selector.includes('::placeholder'));
  assert.deepEqual(
    rules.map((r) => r.selector),
    [".bake-textinput[style*='--bake-placeholder-color']::placeholder"],
  );
  assert.equal(rules[0].decls.get('color'), 'var(--bake-placeholder-color) !important');
});

test('every shared rule stays at zero specificity so author class and style win', () => {
  const rules = parseRules(splitControlSections(CONTROLS_CSS).shared);
  assert.ok(rules.length >= 7, 'switch, range, slider, track, fill, thumb and disabled');
  for (const rule of rules) assert.deepEqual(specificity(rule.selector), [0, 0, 0], rule.selector);
});

test('no rule gives TextInput a width: it stays auto, so it stretches in a column and is intrinsic in a row', () => {
  const { shared, web, native } = splitControlSections(CONTROLS_CSS);
  for (const rule of parseRules(shared + web + native)) {
    if (
      !/^:where\(input|^input|^textarea|bake-textinput/.test(rule.selector) ||
      rule.selector.includes('[data-bake-switch]')
    ) {
      continue;
    }
    for (const property of ['width', 'min-width', 'max-width', 'inline-size', 'flex', 'align-self']) {
      assert.ok(!rule.decls.has(property), `${rule.selector} sets ${property}`);
    }
  }
});

test('a disabled switch and slider are equally dim on the web and on a host that draws the switch', () => {
  const file = new URL('../../../native/rust/crates/bake-css/src/user_agent.rs', import.meta.url);
  const native = /input\[data-bake-switch\]:disabled \{ opacity: ([\d.]+) \}/.exec(readFileSync(file, 'utf8'));
  assert.ok(native, 'the core has a rule for a disabled switch');
  const { shared, web } = splitControlSections(CONTROLS_CSS);
  const opacity = (selector: string) =>
    parseRules(shared + web)
      .find((r) => r.selector === selector)
      ?.decls.get('opacity');
  assert.equal(opacity(':where(input[data-bake-switch]:not(.native):disabled)'), native[1]);
  assert.equal(opacity(':where(.bake-ui-slider.bake-ui-disabled)'), native[1]);
});
