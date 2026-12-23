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

const MISSING = Object.keys(INTL_INSTEAD).map((m) => `Intl.${m}`);

/** The diagnostic text where `Intl` goes somewhere the build cannot follow and no locales are set. */
export function intlUnknownMessage(target: string): string {
  return (
    `The build cannot tell which \`Intl\` member is read here, and ${target} has no ${MISSING.slice(0, -1).join(', ')} or ${MISSING.at(-1)}. ` +
    `Set \`locales\` in bake.config.ts to add all of them, or name the member where \`Intl\` is used, such as \`Intl.NumberFormat\` (intl-unsupported).`
  );
}

/** The diagnostic text for `DateTimeFormat.formatRange` and the other range methods. */
export function intlRangeMessage(name: string, target: string): string {
  const method = name.split('.')[1];
  return (
    `\`Intl.${name}\` is not supported on ${target}, and \`locales\` does not add it. ` +
    `Instead: format both ends with \`format\` and join them, or test \`typeof formatter.${method} === 'function'\` first (intl-unsupported).`
  );
}

/** The diagnostic text for a range method of an object the build does not know. */
export function intlHiddenRangeMessage(target: string): string {
  return (
    `If this is an \`Intl\` formatter, the call fails on ${target}: it has no \`formatRange\` or \`formatRangeToParts\`, and \`locales\` does not add them. ` +
    `Instead: format both ends with \`format\` and join them, or test that the method exists first (intl-unsupported).`
  );
}
