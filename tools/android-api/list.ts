// The Android API check without Gradle, git or files: Lint's XML -> findings per file and API, and
// the comparison with the checked-in list. tools/check-android-api.ts does the I/O.

/** The Lint checks that report an API newer than minSdk. */
export const LINT_CHECKS: ReadonlySet<string> = new Set(['NewApi', 'InlinedApi', 'UnusedAttribute']);

/** File -> API -> how many times Lint reports it there. Lines are left out, so moved code stays listed. */
export type ApiList = Record<string, Record<string, number>>;

/**
 * Methods that are public later and that Android 9 has as hidden methods an app may call. One file
 * calls them, behind a check that survives a device without them. An addition needs a review.
 */
export interface HiddenOnAndroid9 {
  source: string;
  file: string;
  methods: Record<string, string>;
}

export interface ApiFinding {
  file: string;
  api: string;
  level: number;
  line: number;
}

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

function attribute(tag: string, name: string): string | undefined {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value?.replace(/&(?:#x([\da-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, hex, dec, name) =>
    name ? XML_ENTITIES[name.toLowerCase()] : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)),
  );
}

/**
 * The findings of one Lint XML report. `repoPath` maps Lint's file name to the repository's, or to
 * null for a generated copy whose source is checked elsewhere. An issue this cannot read is an error:
 * a silently dropped finding would pass the check.
 */
export function parseLintReport(xml: string, repoPath: (file: string) => string | null): ApiFinding[] {
  if (!/<issues\s[^>]*\bby="lint /.test(xml) || !/<\/issues>\s*$/.test(xml))
    throw new Error('not a complete Lint report');
  const findings: ApiFinding[] = [];
  for (const [, issue, body] of xml.matchAll(/<issue\s([^>]*)>([\s\S]*?)<\/issue>/g)) {
    const tag = ` ${issue}`;
    const id = attribute(tag, 'id');
    const message = attribute(tag, 'message') ?? '';
    const location = /<location(\s[^>]*)>/.exec(body)?.[1] ?? '';
    const file = attribute(location, 'file');
    if (!id || !LINT_CHECKS.has(id)) throw new Error(`Lint could not check the sources: ${id}: ${message}`);
    const api = /`([^`]+)`/.exec(message)?.[1];
    const level = /API level (\d+)/.exec(message)?.[1];
    if (!file || !api || !level) throw new Error(`cannot read this Lint finding: ${id}: ${message}`);
    const path = repoPath(file);
    if (path !== null)
      findings.push({ file: path, api, level: Number(level), line: Number(attribute(location, 'line') ?? 1) });
  }
  return findings;
}

/** The list for these findings, sorted. */
export function toList(findings: readonly ApiFinding[]): ApiList {
  const list: ApiList = {};
  const sorted = [...findings].sort((a, b) => compare(a.file, b.file) || compare(a.api, b.api));
  for (const { file, api } of sorted) {
    const apis = (list[file] ??= {});
    apis[api] = (apis[api] ?? 0) + 1;
  }
  return list;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function serializeList(list: ApiList): string {
  return `${JSON.stringify(list, null, 2)}\n`;
}

/** Parse the checked-in list. It must be exactly what `--write` prints, so a duplicate key cannot hide. */
export function parseList(text: string): ApiList {
  const list = JSON.parse(text) as ApiList;
  if (list === null || typeof list !== 'object' || Array.isArray(list)) throw new Error('the list must be an object');
  for (const [file, apis] of Object.entries(list)) {
    if (apis === null || typeof apis !== 'object' || !Object.keys(apis).length)
      throw new Error(`${file}: no API listed`);
    for (const [api, count] of Object.entries(apis)) {
      if (!Number.isInteger(count) || count < 1) throw new Error(`${file}: ${api}: the count must be 1 or more`);
    }
  }
  const sorted = Object.fromEntries(
    Object.keys(list)
      .sort(compare)
      .map((file) => [file, Object.fromEntries(Object.entries(list[file]).sort(([a], [b]) => compare(a, b)))]),
  );
  if (serializeList(sorted) !== text.replaceAll('\r\n', '\n')) throw new Error('entries must be sorted and unique');
  return list;
}

/**
 * Takes the approved calls out of the findings. They count only in their one file: the same method
 * anywhere else stays a finding. An approved method that is no longer called there is a problem.
 */
export function withoutApproved(
  findings: readonly ApiFinding[],
  approved: HiddenOnAndroid9,
): { findings: ApiFinding[]; problems: string[] } {
  const inFile = (f: ApiFinding) => f.file === approved.file && Object.hasOwn(approved.methods, f.api);
  const called = new Set(findings.filter(inFile).map((f) => f.api));
  return {
    findings: findings.filter((f) => !inFile(f)),
    problems: Object.keys(approved.methods)
      .filter((api) => !called.has(api))
      .map((api) => `${approved.file}: ${api} is approved but not called. Remove its entry`),
  };
}

/** Today's findings against the list: a new or repeated use fails, and so does an entry that is no longer true. */
export function compareWithList(findings: readonly ApiFinding[], list: ApiList): string[] {
  const problems: string[] = [];
  const found = toList(findings);
  for (const [file, apis] of Object.entries(found)) {
    for (const [api, count] of Object.entries(apis)) {
      const allowed = list[file]?.[api] ?? 0;
      if (count <= allowed) continue;
      const uses = findings.filter((f) => f.file === file && f.api === api);
      const lines = [...new Set(uses.map((f) => f.line))].join(', ');
      problems.push(`${file}:${lines}: ${api} needs API ${uses[0].level} (found ${count}, listed ${allowed})`);
    }
  }
  for (const [file, apis] of Object.entries(list)) {
    for (const [api, allowed] of Object.entries(apis)) {
      const count = found[file]?.[api] ?? 0;
      if (count < allowed)
        problems.push(`${file}: ${api}: listed ${allowed}, found ${count}. Lower or remove the entry`);
    }
  }
  return problems;
}

/**
 * The list only shrinks: no API may have more uses in total than on the base. The total is over all
 * files, so listed code can move to a new file.
 */
export function findGrowth(base: ApiList, list: ApiList): string[] {
  const before = totals(base);
  return [...totals(list)]
    .filter(([api, count]) => count > (before.get(api) ?? 0))
    .map(([api, count]) => `${api}: the list only shrinks (${before.get(api) ?? 0} uses on the base, now ${count})`);
}

const LIBRARY = 'native/android/bakenative/';

/**
 * Listed uses in the library. None may be there: the check of the dex after R8 allows a call that R8
 * moved because Lint has seen a version check in front of it, and a listed use has none.
 */
export function findInLibrary(list: ApiList): string[] {
  return Object.entries(list)
    .filter(([file]) => file.startsWith(LIBRARY))
    .flatMap(([file, apis]) =>
      Object.keys(apis).map(
        (api) => `${file}: ${api} is listed. Every app gets this code, so it needs a version check`,
      ),
    );
}

/** One line per file, so that a passing check still names every open use. */
export function describeList(list: ApiList): string[] {
  return Object.entries(list).map(
    ([file, apis]) =>
      `  ${file}: ${Object.entries(apis)
        .map(([api, count]) => (count > 1 ? `${api} (${count})` : api))
        .join(', ')}`,
  );
}

function totals(list: ApiList): Map<string, number> {
  const total = new Map<string, number>();
  for (const apis of Object.values(list)) {
    for (const [api, count] of Object.entries(apis)) total.set(api, (total.get(api) ?? 0) + count);
  }
  return total;
}

/** Lint's file name -> the repository path. Staged and generated Kotlin copies map to their source. */
export function repoPathOf(file: string, root: string, staged: string): string | null {
  const path = resolveDots(file);
  const inStaged = after(path, `${resolveDots(staged)}/src/main/kotlin/`);
  if (inStaged !== null) return inStaged.startsWith('app/') ? `registry/modules/${inStaged.slice(4)}` : null;
  const inRepo = after(path, `${resolveDots(root)}/`);
  if (inRepo === null) throw new Error(`Lint reported a file outside the repository: ${file}`);
  // Copies of registry modules (examples/brownfield-modules.ts, copyRegistryViews): checked from the staged ones.
  if (/^examples\/android-brownfield\/(?:app\/)?build\//.test(inRepo)) return null;
  return inRepo;
}

function after(path: string, prefix: string): string | null {
  // Windows drive letters and folder names differ in case between tools.
  const same = /^[a-z]:/i.test(prefix) ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix);
  return same ? path.slice(prefix.length) : null;
}

function resolveDots(file: string): string {
  const out: string[] = [];
  for (const part of file.replaceAll('\\', '/').split('/')) {
    if (part === '..') out.pop();
    else if (part !== '.') out.push(part);
  }
  return out.join('/').replace(/\/$/, '');
}
