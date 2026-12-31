// The CSS check of the first-screen preview's mock host (`__bn.lintInlineStyle`), which a device answers
// with its CSS engine. The checker is a process, so the declarations of one render go to it together.
import { lintCSS } from './build-checks.ts';
import { BoundedCache } from './dev-cache.ts';

type Lint = (css: string) => string | null;
type Check = (declarations: string[]) => Map<string, string>;

/**
 * Evaluates with a host that accepts and collects every declaration. When the checker refuses one, evaluates
 * again with a host that says so: the error then comes from the view that has the style.
 */
export function withInlineCssCheck<T>(evaluate: (lint: Lint) => T, check: Check): T {
  const asked = new Set<string>();
  const result = evaluate((css) => {
    asked.add(css);
    return null;
  });
  const refused = asked.size > 0 ? check([...asked]) : new Map<string, string>();
  return refused.size > 0 ? evaluate((css) => refused.get(css) ?? null) : result;
}

const verdicts = new BoundedCache<string, string | null>(4096);

/** The refused declarations with the checker's message. A build of several screens asks for each once. */
export function refusedInlineCss(target: string): Check {
  return (declarations) => {
    const fresh = declarations.filter((css) => !verdicts.has(`${target}:${css}`));
    if (fresh.length > 0) {
      const sources = fresh.map((css, i) => ({ file: String(i), line: 1, css: `x { ${css} }` }));
      const found: { file: string; id: string; message: string }[] = lintCSS({ sources, target });
      for (const css of fresh) verdicts.set(`${target}:${css}`, null);
      for (const { file, id, message } of found) {
        // This rule reads the whole element, not one declaration.
        if (id !== 'css-line-clamp-overflow') verdicts.set(`${target}:${fresh[Number(file)]}`, message);
      }
    }
    const refused = new Map<string, string>();
    for (const css of declarations) {
      const message = verdicts.get(`${target}:${css}`);
      if (message) refused.set(css, message);
    }
    return refused;
  };
}
