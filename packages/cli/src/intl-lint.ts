import { gzipSync } from 'node:zlib';
import {
  type IntlLink,
  HERMES_TARGETS,
  formatjsEnabled,
  intlHiddenRangeMessage,
  intlMessage,
  intlPlan,
  intlRangeMessage,
  intlReport,
  intlUnknownMessage,
  intlUses,
  isExtension,
  packKinds,
} from '@bake-native/compiler';
import type { BuildFinding, PreparedBundleCheck } from './build-checks.ts';

/**
 * A use of `Intl` that is judged with the others of its package: a member the build cannot follow, or a
 * range method, whose `name` is known only when the build knows the object is a formatter.
 */
export interface HiddenIntl {
  kind: 'member' | 'range';
  name?: string;
  file: string;
  line: number;
  column: number;
}

export interface IntlFindings {
  errors: BuildFinding[];
  hidden: HiddenIntl[];
  /** The APIs `locales` adds that the chunk reads by name. */
  named: string[];
}

/** Checks one emitted chunk, lazy ones included. `linked`: `locales` adds the FormatJS APIs. */
export function intlFindings(
  { program, where }: Pick<PreparedBundleCheck, 'program' | 'where'>,
  target: string,
  linked = false,
): IntlFindings {
  if (!HERMES_TARGETS.has(target)) return { errors: [], hidden: [], named: [] };
  const { members, unknown, ranges, hiddenRanges } = intlReport(program);
  const found = (start: number, message: string) => ({ ...where(start), id: 'intl-unsupported', message });
  const inApp = ranges.filter(({ start }) => !packageOf(where(start).file));
  return {
    errors: [
      ...intlUses(program)
        .filter(({ name }) => !linked || !isExtension(name))
        .map(({ name, start }) => found(start, intlMessage(name, target))),
      ...inApp.map(({ name, start }) => found(start, intlRangeMessage(name, target))),
    ],
    hidden: [
      ...unknown.map(({ start }) => ({ ...where(start), kind: 'member' as const })),
      ...ranges
        .filter((use) => !inApp.includes(use))
        .map(({ name, start }) => ({ ...where(start), kind: 'range' as const, name })),
      ...hiddenRanges.map(({ start }) => ({ ...where(start), kind: 'range' as const })),
    ],
    named: [...new Set(members.map(({ name }) => name).filter(isExtension))],
  };
}

/** `luxon` or `@formatjs/intl` for a file of an installed package. */
function packageOf(file: string): string | undefined {
  const path = file.replaceAll('\\', '/').split('node_modules/');
  return path.length > 1 ? path.at(-1)!.match(/^(@[^/]+\/)?[^/]+/)?.[0] : undefined;
}

/**
 * Judges all hidden uses of a build together, by who can fix them.
 *
 * | | app code | a library |
 * |---|---|---|
 * | `Intl` itself | error; with `locales`, which add every member, a note | one warning, or errors with `strict` |
 * | a range method of a known formatter | error, from intlFindings | one warning, or errors with `strict` |
 * | a range method of an unknown object | warning at the line | nothing |
 */
export function judgeHiddenIntl(
  hidden: HiddenIntl[],
  target: string,
  { locales, strict }: { locales: boolean; strict: boolean },
): { errors: BuildFinding[]; warnings: string[] } {
  const errors: BuildFinding[] = [];
  const ranges: string[] = [];
  const calls = new Map<string, HiddenIntl[]>();
  const members = new Map<string, HiddenIntl[]>();
  for (const use of hidden) {
    const name = packageOf(use.file);
    const { kind, name: method, ...at } = use;
    if (kind === 'range' && method && name) {
      if (strict) errors.push({ ...at, id: 'intl-unsupported', message: intlRangeMessage(method, target) });
      else calls.set(name, [...(calls.get(name) ?? []), use]);
    } else if (kind === 'range') {
      if (!name) ranges.push(`${at.file}:${at.line}:${at.column}: warning: ${intlHiddenRangeMessage(target)}`);
    } else if (name ? strict : !locales) {
      errors.push({ ...at, id: 'intl-unsupported', message: intlUnknownMessage(target) });
    } else {
      const owner = name ?? '';
      members.set(owner, [...(members.get(owner) ?? []), use]);
    }
  }
  const warnings = [
    ...[...members].map(([name, uses]) => memberWarning(name, uses, target, locales)),
    ...[...calls].map(([name, uses]) => rangeWarning(name, uses, target)),
    ...ranges,
  ];
  return { errors, warnings };
}

const STRICT = 'To stop the build here instead, set `intl: { strict: true }` in bake.config.ts (intl-unsupported).';

/** `src/a.js:3 and 2 more places`. */
function places([first, ...rest]: HiddenIntl[]): string {
  const more = rest.length ? ` and ${rest.length} more ${rest.length === 1 ? 'place' : 'places'}` : '';
  return `${first.file}:${first.line}${more}`;
}

function rangeWarning(name: string, uses: HiddenIntl[], target: string): string {
  return `${name}: It calls \`Intl.${uses[0].name}\`, which ${target} lacks and \`locales\` does not add, so the call fails on the device. At ${places(uses)}. ${STRICT}`;
}

function memberWarning(name: string, uses: HiddenIntl[], target: string, locales: boolean): string {
  const effect = locales
    ? 'The build cannot tell which `Intl` APIs it reads, so all eight that Hermes lacks are added.'
    : `The build cannot tell which \`Intl\` APIs it reads. One that ${target} lacks can fail on the device; \`locales\` in bake.config.ts adds them.`;
  const text = `${effect} At ${places(uses)}.`;
  if (!name)
    return `${text} Name the API there, such as \`Intl.PluralRules\`, to add only that one (intl-unsupported).`;
  return `${name}: ${text} ${STRICT}`;
}

/**
 * What the app gains because some use hides its API and all of them are added: the language data that
 * the `named` ones do not need. Said once per build, since the data is added once. The native library
 * is not counted: the host build makes it, later.
 */
export function intlSizeWarning(link: IntlLink, named: readonly string[]): string | undefined {
  const kinds = packKinds([...named]);
  const needed = new Set(link.packs.filter((p) => kinds.includes(p.kind)).map((p) => p.json));
  const added = Buffer.from([...new Set(link.packs.map((p) => p.json))].filter((json) => !needed.has(json)).join(''));
  if (!added.length) return;
  const kB = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;
  const languages = new Intl.ListFormat('en').format(link.locales);
  return `The \`Intl\` APIs added because the build cannot tell which ones are read bring ${kB(added.length)} of language data for ${languages} (${kB(gzipSync(added).length)} compressed) into the app, without the native library (intl-unsupported).`;
}

/**
 * Checks the modules of a `bake dev` patch. `linked`: the APIs the running app has. Undefined when
 * the patch reads one that `locales` adds but the app was built without: only a full build links it.
 */
export function intlPatchFindings(
  chunks: Pick<PreparedBundleCheck, 'program' | 'where'>[],
  target: string,
  opts: { locales?: string[]; intl?: { strict?: boolean } },
  linked: readonly string[],
): { errors: BuildFinding[]; warnings: string[] } | undefined {
  const locales = formatjsEnabled(target, opts.locales);
  const programs = chunks.map((c) => c.program);
  if (locales && intlPlan(programs, opts.locales!)?.apis.some((api) => !linked.includes(api))) return;
  const found = chunks.map((c) => intlFindings(c, target, locales));
  const judged = judgeHiddenIntl(
    found.flatMap((f) => f.hidden),
    target,
    { locales, strict: !!opts.intl?.strict },
  );
  return { errors: [...found.flatMap((f) => f.errors), ...judged.errors], warnings: judged.warnings };
}
