// Which export of an app or screen file the generated entry shows.
import { existsSync, readFileSync } from 'node:fs';

/** Whether module source text exports `App` or a default. Text, not an AST: a .tsrx file is not TypeScript yet. */
export function exportsComponent(source: string): boolean {
  const code = source.replace(/\/\*[^]*?\*\//g, '');
  return (
    /^\s*export\s+(?:default\b|(?:async\s+)?(?:function|const|let|var|class)\s+App\b)/m.test(code) ||
    /^\s*export\s*\{[^}]*\b(?:App|default)\s*(?:,[^}]*)?\}/m.test(code)
  );
}

/**
 * The expression for the component of `module` (a namespace import of `file`): `App` and the default
 * export in `order`, then its first function. That last step keeps every export of the file in the
 * bundle, with the views only they show, so it is left out when the file has an `App` or a default.
 */
export function entryComponent(module: string, file: string, order: readonly ['App' | 'default', 'App' | 'default']) {
  const named = order.map((name) => `${module}.${name}`).join(' ?? ');
  if (existsSync(file) && exportsComponent(readFileSync(file, 'utf8'))) return named;
  return `${named} ?? Object.values(${module}).find((v) => typeof v === 'function')`;
}
