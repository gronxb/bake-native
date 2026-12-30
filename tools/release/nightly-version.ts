#!/usr/bin/env node
// Computes the next nightly version (`x.y.z-nightly-YYYYMMDD.N`, UTC) and npm dist-tag:
//   node tools/release/nightly-version.ts [--base <x.y.z>] [--date <YYYY-MM-DD>] [--github-output]
//
// - Without `--base`, reads packages/core/package.json. When that version is a stable release
//   already on npm (e.g. 0.15.0), the nightly targets the next patch (0.15.1-nightly-YYYYMMDD.1)
//   so semver orders it after the published release (`0.15.0 < 0.15.1-nightly-... < 0.15.1`).
// - With `--base <version>`, uses its `x.y.z` directly (`0.16.0` -> `0.16.0-nightly-YYYYMMDD.1`).
// - Increments the trailing `.N` counter against both local git tags (`v*`) and published npm
//   versions of `@bake-native/core` so repeated nightly builds on the same UTC date never collide.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { beyondZero } from '../check-versions.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const NIGHTLY_TAG_RE = /^v\d+\.\d+\.\d+-nightly-\d{8}\.\d+$/;
const DIST_TAG_RE = /^[a-z][a-z0-9._-]*$/i;

/** Whether `version` is a nightly prerelease (`x.y.z-nightly-YYYYMMDD.N` or any `-nightly` prerelease). */
export function isNightlyVersion(version: string): boolean {
  return /-nightly(?:[.-]|$)/.test(version);
}

/** npm dist-tag for a release version: `nightly` for nightly builds, `next` for other prereleases, `latest` for stable. */
export function resolveDistTag(version: string, explicitTag?: string): string {
  if (explicitTag !== undefined && explicitTag !== '') {
    if (!DIST_TAG_RE.test(explicitTag)) {
      throw new Error(`Invalid npm dist-tag ${JSON.stringify(explicitTag)}`);
    }
    return explicitTag;
  }
  if (isNightlyVersion(version)) return 'nightly';
  return version.includes('-') ? 'next' : 'latest';
}

/** Formats `date` as UTC `YYYYMMDD`. */
export function formatUtcDate(date: Date = new Date()): string {
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date for nightly version');
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function parseSemver(
  version: string,
  label: string,
): { major: number; minor: number; patch: number; prerelease: boolean } {
  const m = SEMVER_RE.exec(version.trim());
  if (!m) throw new Error(`${label} is not a valid semver (x.y.z[-pre]): ${JSON.stringify(version)}`);
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: Boolean(m[4]),
  };
}

/**
 * Resolves the `x.y.z` base of a nightly version:
 * - explicit `--base`: strip any prerelease suffix and use `x.y.z` directly.
 * - implicit `coreVersion`: if already a prerelease or not yet published on npm, keep `x.y.z`;
 *   if already published as a stable release, bump patch (`x.y.(z+1)`).
 */
export function nextNightlyBase(
  coreVersion: string,
  { explicitBase, published = true }: { explicitBase?: string; published?: boolean } = {},
): string {
  const raw = explicitBase?.trim();
  if (raw) {
    const { major, minor, patch } = parseSemver(raw, 'nightly base version');
    const base = `${major}.${minor}.${patch}`;
    const issues = beyondZero('the nightly version', base);
    if (issues.length) throw new Error(issues.join('; '));
    return base;
  }
  const { major, minor, patch, prerelease } = parseSemver(coreVersion, '@bake-native/core version');
  const base = prerelease || !published ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`;
  const issues = beyondZero('the nightly version', base);
  if (issues.length) throw new Error(issues.join('; '));
  return base;
}

/**
 * Computes `x.y.z-nightly-YYYYMMDD.N`, skipping any version already present in `existingVersions`
 * or `existingTags` (with or without leading `v`).
 */
export function computeNightlyVersion({
  baseVersion,
  date = new Date(),
  existingVersions = [],
  existingTags = [],
}: {
  baseVersion: string;
  date?: Date;
  existingVersions?: Iterable<string>;
  existingTags?: Iterable<string>;
}): string {
  const { major, minor, patch } = parseSemver(baseVersion, 'nightly base version');
  const base = `${major}.${minor}.${patch}`;
  const issues = beyondZero('the nightly version', base);
  if (issues.length) throw new Error(issues.join('; '));
  const taken = new Set<string>();
  for (const v of existingVersions) taken.add(v.replace(/^v/, ''));
  for (const t of existingTags) taken.add(t.replace(/^v/, ''));
  const prefix = `${base}-nightly-${formatUtcDate(date)}`;
  let idx = 1;
  while (taken.has(`${prefix}.${idx}`)) idx += 1;
  return `${prefix}.${idx}`;
}

/** Returns the first nightly release tag pointing at HEAD, or null if none exist. */
export function findNightlyTagOnCommit(tagsOnHead: readonly string[]): string | null {
  return tagsOnHead.find((tag) => NIGHTLY_TAG_RE.test(tag.trim())) ?? null;
}

function readNpmVersions(pkgName: string): string[] {
  const args = ['view', pkgName, 'versions', '--json', '--fetch-retries=2'];
  const r =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm', ...args], { encoding: 'utf8' })
      : spawnSync('npm', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    const out = `${r.stderr ?? ''}\n${r.stdout ?? ''}`;
    if (/\bE404\b|404 Not Found/i.test(out)) return [];
    throw new Error(`npm view ${pkgName} versions failed (exit ${r.status}): ${out.trim()}`);
  }
  if (!r.stdout.trim()) return [];
  const parsed = JSON.parse(r.stdout);
  if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
  if (typeof parsed === 'string') return [parsed];
  return [];
}

function readGitNightlyTags(): string[] {
  const r = spawnSync('git', ['tag', '-l', 'v*-nightly-*'], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      date: { type: 'string' },
      'github-output': { type: 'boolean', default: false },
    },
  });
  const corePkg = JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8'));
  const coreVersion = String(corePkg.version);
  const existingVersions = readNpmVersions(String(corePkg.name));
  const existingTags = readGitNightlyTags();
  const published = existingVersions.includes(coreVersion);
  const baseVersion = nextNightlyBase(coreVersion, { explicitBase: values.base, published });
  const date = values.date ? new Date(`${values.date}T00:00:00Z`) : new Date();
  const nightly = computeNightlyVersion({ baseVersion, date, existingVersions, existingTags });
  process.stderr.write(`Base version: ${baseVersion} (core=${coreVersion}, published=${published})\n`);
  process.stderr.write(`Nightly version: ${nightly}\n`);
  process.stdout.write(values['github-output'] ? `version=${nightly}\n` : `${nightly}\n`);
}
