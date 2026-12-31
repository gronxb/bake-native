#!/usr/bin/env node
// The release notes of one version, for the GitHub release:
//   node tools/release/notes.ts <version>                          (CHANGELOG.md section)
//   node tools/release/notes.ts --nightly <version> [--commit sha] (nightly prerelease notes)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isNightlyVersion } from './nightly-version.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_GITHUB_RELEASE_BODY = 120_000;
const MAX_NIGHTLY_COMMITS = 100;

function truncateForGitHub(body: string, footer: string): string {
  if (body.length <= MAX_GITHUB_RELEASE_BODY) return body;
  const cutoff = body.lastIndexOf('\n', MAX_GITHUB_RELEASE_BODY - footer.length);
  return body.slice(0, cutoff > 0 ? cutoff : MAX_GITHUB_RELEASE_BODY - footer.length) + footer;
}

/** Extracts the Markdown body for `version` from `packages/core/CHANGELOG.md`. */
export function renderChangelogNotes(changelog: string, version: string): string {
  const log = changelog.replace(/\r\n/g, '\n');
  const start = log.indexOf(`\n## ${version}\n`);
  if (!version || start < 0) {
    throw new Error(`no "## ${version}" section in packages/core/CHANGELOG.md`);
  }
  const rest = log.slice(start + 1);
  const end = rest.indexOf('\n## ', 1);
  const body = (end < 0 ? rest : rest.slice(0, end)).split('\n').slice(1).join('\n').trim();
  const footer = `\n\n---\n\n*(Truncated to fit GitHub Releases' 125,000-character limit. See full changelog in [packages/core/CHANGELOG.md](https://github.com/gronxb/bake-native/blob/main/packages/core/CHANGELOG.md).)*`;
  return truncateForGitHub(body, footer) + '\n';
}

/** Renders Markdown release notes for a nightly prerelease (`x.y.z-nightly-YYYYMMDD.N`). */
export function renderNightlyNotes({
  version,
  commit,
  previousTag,
  commits = [],
}: {
  version: string;
  commit?: string;
  previousTag?: string | null;
  commits?: readonly string[];
}): string {
  const lines = [
    `Nightly prerelease \`${version}\`${commit ? ` built from \`${commit.slice(0, 12)}\`` : ''}.`,
    '',
    '### Install',
    '',
    '```bash',
    'pnpm add @bake-native/core@nightly @bake-native/react@nightly',
    'pnpm add -D bake-native@nightly',
    '# or scaffold a fresh app:',
    'pnpm create bake-app@nightly',
    '```',
  ];
  if (commits.length > 0) {
    const shown = commits.slice(0, MAX_NIGHTLY_COMMITS);
    lines.push('', `### Changes${previousTag ? ` since \`${previousTag}\`` : ''}`, '');
    for (const entry of shown) lines.push(`- ${entry}`);
    if (commits.length > shown.length) {
      lines.push(`- *(and ${commits.length - shown.length} more commits)*`);
    }
  }
  const body = lines.join('\n').trim();
  const footer = "\n\n---\n\n*(Truncated to fit GitHub Releases' 125,000-character limit.)*";
  return truncateForGitHub(body, footer) + '\n';
}

function readPreviousReleaseTag(): string | null {
  const r = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v0.*'], {
    cwd: repo,
    encoding: 'utf8',
  });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

function readCommitsSince(previousTag: string | null): string[] {
  const range = previousTag ? `${previousTag}..HEAD` : ['-n', '30', 'HEAD'];
  const args = Array.isArray(range) ? ['log', ...range, '--format=%h %s'] : ['log', range, '--format=%h %s'];
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      nightly: { type: 'boolean', default: false },
      commit: { type: 'string' },
    },
  });
  const version = positionals[0] ?? '';
  if (!version) {
    console.error('usage: notes.ts [--nightly] [--commit <sha>] <version>');
    process.exit(2);
  }
  if (values.nightly || isNightlyVersion(version)) {
    const previousTag = readPreviousReleaseTag();
    const commits = readCommitsSince(previousTag);
    const commit = values.commit || process.env.GITHUB_SHA || undefined;
    process.stdout.write(renderNightlyNotes({ version, commit, previousTag, commits }));
  } else {
    try {
      const log = readFileSync(join(repo, 'packages/core/CHANGELOG.md'), 'utf8');
      process.stdout.write(renderChangelogNotes(log, version));
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
  }
}
