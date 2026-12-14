import { freeReferences } from './fail-closed/scope.ts';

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

/** The diagnostic text for `Intl.<name>` on `target`. */
export function intlMessage(name: string, target: string): string {
  return (
    `\`Intl.${name}\` is not supported on ${target}: Hermes has no Intl.${name} on any native target (only ${[...HERMES_INTL].map((m) => `Intl.${m}`).join(', ')}). ` +
    (Object.hasOwn(INTL_INSTEAD, name) ? 'Declare locales in bake.config.ts to link the FormatJS extension. ' : '') +
    `Instead: ${INTL_INSTEAD[name] ?? INSTEAD_DEFAULT}, or guard with \`typeof Intl.${name} !== 'undefined'\` and keep that fallback (intl-unsupported).`
  );
}

const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);
const literalKey = (node: any): string | null =>
  node?.type === 'Literal' && typeof node.value === 'string' ? node.value : null;

/**
 * Finds global Intl members in a transformed program, excluding Hermes built-ins by default:
 * `Intl.PluralRules`, `Intl['Segmenter']` and `const { ListFormat } = Intl`. Feature detection
 * (`typeof Intl.PluralRules`, `'Segmenter' in Intl`) is not a use. Returns { name, start } per
 * finding, `name` being the member.
 */
export function intlUses(program: any, includeBuiltins = false): { name: string; start: number }[] {
  const found: { name: string; start: number }[] = [];
  let free: Set<number> | undefined;
  function isGlobal(node: any) {
    free ??= new Set(
      freeReferences(program)
        .filter((r) => !r.member)
        .map((r) => r.node.start),
    );
    return free.has(node.start);
  }
  // `Intl` or `globalThis.Intl` (`global`, `self`, `window`).
  const isIntl = (node: any): boolean =>
    (node?.type === 'Identifier' && node.name === 'Intl' && isGlobal(node)) ||
    (node?.type === 'MemberExpression' &&
      !node.computed &&
      node.property?.name === 'Intl' &&
      node.object?.type === 'Identifier' &&
      GLOBALS.has(node.object.name) &&
      isGlobal(node.object));
  const visit = (node: any, parent: any): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'MemberExpression' && isIntl(node.object)) {
      const name = node.computed ? literalKey(node.property) : node.property?.name;
      const guarded = parent?.type === 'UnaryExpression' && parent.operator === 'typeof';
      if (name && (includeBuiltins || !HERMES_INTL.has(name)) && !guarded)
        found.push({ name, start: node.property.start });
    }
    if (node.type === 'VariableDeclarator' && isIntl(node.init) && node.id?.type === 'ObjectPattern') {
      for (const p of node.id.properties) {
        const name = p.type === 'Property' ? (p.computed ? literalKey(p.key) : p.key?.name) : null;
        if (name && (includeBuiltins || !HERMES_INTL.has(name))) found.push({ name, start: p.key.start });
      }
    }
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end' || k === 'loc') continue;
      const v = node[k];
      if (Array.isArray(v)) for (const c of v) visit(c, node);
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v, node);
    }
  };
  visit(program, null);
  return found;
}
