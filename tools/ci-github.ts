// What the CI plans read: git, the changed files of a pull request, and GitHub's REST API.
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type GitRunner = (args: string[]) => string;
/** GET on `/repos/<repository>/<path>`; throws unless GitHub answers with success. */
export type GithubApi = (path: string) => Promise<unknown>;

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const runGit: GitRunner = (args) =>
  execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

export const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * The changed files of a pull request, from GitHub's merge commit (`refs/pull/<N>/merge`): its first parent
 * is the base. null when the checkout is no merge commit or git fails.
 */
export function detectPrChangedFiles(git: GitRunner): string[] | null {
  try {
    git(['rev-parse', '--verify', 'HEAD^2']);
    return lines(git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']));
  } catch {
    return null;
  }
}

/** The head commit of the pull request that the squash commit `HEAD` names in its title, or null. */
export function mergedPullHead(git: GitRunner): { readonly number: number; readonly head: string } | null {
  const number = Number(/\(#(\d+)\)$/.exec(git(['log', '-1', '--format=%s', 'HEAD']).trim())?.[1] ?? 0);
  if (!number) return null;
  git(['fetch', '--quiet', '--no-tags', 'origin', `refs/pull/${number}/head`]);
  return { number, head: git(['rev-parse', 'FETCH_HEAD']).trim() };
}

export const treeOf = (git: GitRunner, commit: string): string => git(['rev-parse', `${commit}^{tree}`]).trim();

export function githubApi(repository: string): GithubApi {
  const base = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  return async (path) => {
    const res = await fetch(`${base}/repos/${repository}/${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path.split('?')[0]}`);
    return res.json();
  };
}
