import {
  HERMES_TARGETS,
  intlHiddenRangeMessage,
  intlMessage,
  intlRangeMessage,
  intlReport,
  intlUnknownMessage,
  intlUses,
  isExtension,
} from '@bake-native/compiler';
import type { BuildFinding, PreparedBundleCheck } from './build-checks.ts';

/** A use of `Intl` the build cannot follow: a member, or a range method of an object it does not know. */
export interface HiddenIntl {
  kind: 'member' | 'range';
  file: string;
  line: number;
  column: number;
}

/** Checks one emitted chunk, lazy ones included. `linked`: `locales` adds the FormatJS APIs. */
export function intlFindings(
  { program, where }: Pick<PreparedBundleCheck, 'program' | 'where'>,
  target: string,
  linked = false,
): { errors: BuildFinding[]; hidden: HiddenIntl[] } {
  if (!HERMES_TARGETS.has(target)) return { errors: [], hidden: [] };
  const { unknown, ranges, hiddenRanges } = intlReport(program);
  const found = (start: number, message: string) => ({ ...where(start), id: 'intl-unsupported', message });
  return {
    errors: [
      ...intlUses(program)
        .filter(({ name }) => !linked || !isExtension(name))
        .map(({ name, start }) => found(start, intlMessage(name, target))),
      ...ranges.map(({ name, start }) => found(start, intlRangeMessage(name, target))),
    ],
    hidden: [
      ...unknown.map(({ start }) => ({ ...where(start), kind: 'member' as const })),
      ...hiddenRanges.map(({ start }) => ({ ...where(start), kind: 'range' as const })),
    ],
  };
}

/** `luxon` or `@formatjs/intl` for a file of an installed package. */
function packageOf(file: string): string | undefined {
  const path = file.replaceAll('\\', '/').split('node_modules/');
  return path.length > 1 ? path.at(-1)!.match(/^(@[^/]+\/)?[^/]+/)?.[0] : undefined;
}

/**
 * Judges all hidden uses of a build together. The app's author can fix app code, so there each is an
 * error, except that `locales` add every member: then the build only says so. A library gives one
 * warning, or errors with `intl: { strict: true }`.
 */
export function judgeHiddenIntl(
  hidden: HiddenIntl[],
  target: string,
  { locales, strict }: { locales: boolean; strict: boolean },
): { errors: BuildFinding[]; warnings: string[] } {
  const errors: BuildFinding[] = [];
  const packages = new Map<string, HiddenIntl[]>();
  for (const use of hidden) {
    const name = packageOf(use.file);
    if (name ? !strict : use.kind === 'member' && locales) {
      const owner = name ?? '';
      packages.set(owner, [...(packages.get(owner) ?? []), use]);
      continue;
    }
    const { kind, ...at } = use;
    const message = kind === 'range' ? intlHiddenRangeMessage(target) : intlUnknownMessage(target);
    errors.push({ ...at, id: 'intl-unsupported', message });
  }
  return { errors, warnings: [...packages].map(([name, uses]) => warning(name, uses, target, locales)) };
}

function warning(name: string, uses: HiddenIntl[], target: string, locales: boolean): string {
  const [first, ...rest] = uses;
  const more = rest.length ? ` and ${rest.length} more ${rest.length === 1 ? 'place' : 'places'}` : '';
  const effects: string[] = [];
  if (uses.some((u) => u.kind === 'member'))
    effects.push(
      locales
        ? 'The build cannot tell which `Intl` APIs it reads, so all eight that Hermes lacks are added.'
        : `The build cannot tell which \`Intl\` APIs it reads. One that ${target} lacks can fail on the device; \`locales\` in bake.config.ts adds them.`,
    );
  if (uses.some((u) => u.kind === 'range'))
    effects.push(
      `It calls \`formatRange\` or \`formatRangeToParts\`. If that is an \`Intl\` formatter, it can fail on the device: ${target} has neither.`,
    );
  const text = `${effects.join(' ')} At ${first.file}:${first.line}${more}.`;
  if (!name)
    return `${text} Name the API there, such as \`Intl.PluralRules\`, to add only that one (intl-unsupported).`;
  return `${name}: ${text} To stop the build here instead, set \`intl: { strict: true }\` in bake.config.ts (intl-unsupported).`;
}
