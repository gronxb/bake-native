import { isFeatureTestPosition } from './fail-closed/binding-utils.ts';
import { deadBranches, walkLive } from './fail-closed/dead-branches.ts';
import { freeReferences, staticPropName } from './fail-closed/scope.ts';

// The Intl of every Hermes target (iOS, macOS, Android, Windows): the members lib/VM/JSLib/Intl.cpp
// defines. iOS and macOS format through Foundation, Android and Windows through the platform's ICU
// (docs/design/hermes-intl.md). The web has the browser's whole Intl and is not checked.
export const HERMES_TARGETS = new Set(['ios', 'mac', 'android', 'windows']);
export const HERMES_INTL = new Set(['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales']);

/** What to write instead of an Intl member Hermes does not have. */
export const INTL_INSTEAD: Record<string, string> = {
  PluralRules:
    "choose the plural form in the app's translations (`n === 1 ? one : other`, or the translation library's plural rules)",
  RelativeTimeFormat:
    'a number from `Intl.NumberFormat` and a translated unit (`${n} days ago`), or an absolute date from `Intl.DateTimeFormat`',
  ListFormat: "join the items with the separators of the app's translations (`items.join(', ')`)",
  DisplayNames: "a table of language, region or currency names in the app's translations",
  Segmenter: '`Array.from(text)` for code points, or `String.prototype.split` for words',
  Locale: 'the tag string from `locale()` (or `Intl.getCanonicalLocales(tag)[0]`)',
  supportedValuesOf: 'a fixed list of the calendars, currencies or units the app uses',
  DurationFormat: 'format each part with `Intl.NumberFormat` and join them with translated units',
};
const INSTEAD_DEFAULT = '`Intl.DateTimeFormat`, `Intl.NumberFormat`, `Intl.Collator` or `Intl.getCanonicalLocales`';

/**
 * The diagnostic text for `Intl.<name>` on `target`. `entry`: the whole `intl` list that the app needs, empty in code
 * where bake.config.ts cannot add the API, such as a worker. `change`: whether the app has a list already.
 */
export function intlMessage(
  name: string,
  target: string,
  { entry = [name], change = false }: { entry?: readonly string[]; change?: boolean } = {},
): string {
  const list = `\`intl: [${entry.map((api) => `'${api}'`).join(', ')}]\``;
  return (
    `\`Intl.${name}\` is not supported on ${target}: Hermes has no Intl.${name} on any native target (only ${[...HERMES_INTL].map((m) => `Intl.${m}`).join(', ')}). ` +
    (Object.hasOwn(INTL_INSTEAD, name) && entry.includes(name)
      ? `${change ? `Change \`intl\` in bake.config.ts to ${list}` : `Add ${list} beside \`locales\` in bake.config.ts`}, and the app's binary gets it. `
      : '') +
    `Instead: ${INTL_INSTEAD[name] ?? INSTEAD_DEFAULT}, or guard with \`typeof Intl.${name} !== 'undefined'\` and keep that fallback (intl-unsupported).`
  );
}

const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);

/**
 * Finds global Intl members in a transformed program, excluding Hermes built-ins by default:
 * `Intl.PluralRules`, `Intl['Segmenter']`, `const { ListFormat } = Intl`, and `const i = Intl; i.PluralRules`.
 * Feature detection (`typeof Intl.PluralRules`, `'Segmenter' in Intl`, and positive polarity guards
 * like `if (typeof Intl.PluralRules !== 'undefined')`) and dead template branches are respected.
 * Returns { name, start } per finding, `name` being the member.
 */
export function intlUses(program: any, includeBuiltins = false): { name: string; start: number }[] {
  const found: { name: string; start: number }[] = [];
  const dead = deadBranches(program);
  const scopes = new WeakMap<any, Set<string> | undefined>();
  const guardedPaths = new WeakMap<any, Set<string>>();
  const freeRefs = freeReferences(program, undefined, scopes, guardedPaths);
  const free = new Set(freeRefs.filter((r) => !r.member).map((r) => r.node.start));

  const constBindings = new Map<Set<string>, Map<string, any>>();
  walkLive(
    program,
    (n, parent) => {
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init && parent?.kind === 'const') {
        const s = scopes.get(n.id);
        if (!s) return;
        if (!constBindings.has(s)) constBindings.set(s, new Map());
        constBindings.get(s)!.set(n.id.name, n.init);
      }
    },
    dead,
  );

  const resolve = (node: any): any => {
    let cur = node;
    const seen = new Set<any>();
    while (cur?.type === 'Identifier' && !seen.has(cur)) {
      seen.add(cur);
      const s = scopes.get(cur);
      const next = s ? constBindings.get(s)?.get(cur.name) : undefined;
      if (!next) break;
      cur = next;
    }
    return cur;
  };

  // `Intl`, `globalThis.Intl` (`global`, `self`, `window`), or a `const` alias of `Intl`.
  const isIntl = (rawNode: any): boolean => {
    const node = resolve(rawNode);
    return (
      (node?.type === 'Identifier' && node.name === 'Intl' && free.has(node.start)) ||
      (node?.type === 'MemberExpression' &&
        !node.computed &&
        node.property?.name === 'Intl' &&
        node.object?.type === 'Identifier' &&
        GLOBALS.has(node.object.name) &&
        free.has(node.object.start))
    );
  };

  const isGuarded = (node: any, parent: any, name: string): boolean => {
    if (isFeatureTestPosition(node, parent)) return true;
    if (guardedPaths.get(node)?.has(`Intl.${name}`)) return true;
    return false;
  };

  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'MemberExpression' && isIntl(node.object)) {
        const name = staticPropName(node.property, node.computed);
        if (name && (includeBuiltins || !HERMES_INTL.has(name)) && !isGuarded(node, parent, name)) {
          found.push({ name, start: node.property.start });
        }
      }
      if (node.type === 'VariableDeclarator' && isIntl(node.init) && node.id?.type === 'ObjectPattern') {
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const name = staticPropName(p.key, p.computed);
          if (name && (includeBuiltins || !HERMES_INTL.has(name)) && !guardedPaths.get(node)?.has(`Intl.${name}`)) {
            found.push({ name, start: p.key.start });
          }
        }
      }
    },
    dead,
  );
  return found;
}
