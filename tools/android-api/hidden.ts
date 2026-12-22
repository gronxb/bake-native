// Ways to hide a newer Android API from Lint. The API check fails on them, because a hidden call would
// never reach the list. `@RequiresApi` stays allowed: Lint then reports the callers instead.
import { LINT_CHECKS } from './list.ts';

export interface HiddenApi {
  line: number;
  match: string;
}

/** The files Lint reads its annotations, comments, attributes and settings from. */
export const LINT_INPUT = /\.(?:kt|java|xml|kts|gradle)$/;

const CHECK = `(?:AndroidLint)?(?:${[...LINT_CHECKS].join('|')})`;
const NAMES = new RegExp(`\\b${CHECK}\\b`);
const QUOTED_ALL = /(["'])all\1/i;

export function findHiddenApis(file: string, text: string): HiddenApi[] {
  const found: HiddenApi[] = [];
  const scan = (pattern: RegExp, hides: (argument: string) => boolean) => {
    for (const match of text.matchAll(pattern)) {
      if (!hides(match[1] ?? '')) continue;
      found.push({ line: text.slice(0, match.index).split('\n').length, match: match[0].replace(/\s+/g, ' ') });
    }
  };
  if (/\.(?:kt|java)$/.test(file)) {
    // Lint takes the level from @TargetApi and does not report the callers.
    scan(/\bTargetApi\b/g, () => true);
    // Lint reads its check names from Kotlin's and Java's own annotations too.
    scan(/\bSuppress(?:Lint|Warnings)?\s*\(([^)]*)\)/g, (names) => NAMES.test(names) || QUOTED_ALL.test(names));
    scan(/\/\/\s*noinspection\b([^\n]*)/gi, (names) => NAMES.test(names) || /^\s*all\b/i.test(names));
  } else if (file.endsWith('.xml') && !/(?:^|\/)lint[^/]*\.xml$/.test(file)) {
    scan(/\btools:ignore\s*=\s*("[^"]*"|'[^']*')/g, (names) => NAMES.test(names) || QUOTED_ALL.test(names));
    scan(/<!--\s*suppress\b([\s\S]*?)-->/gi, (names) => NAMES.test(names) || /^\s*all\b/i.test(names));
  } else {
    // Lint settings: a Gradle lint block or a lint.xml.
    scan(new RegExp(`\\b${CHECK}\\b`, 'g'), () => true);
  }
  return found.sort((a, b) => a.line - b.line);
}
