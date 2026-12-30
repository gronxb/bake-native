#!/usr/bin/env node
// Decides if a CI run needs the heavy Linux jobs of `.github/workflows/parity.yml` (unit tests, catalog
// bundles, Android, web and docs), and if it needs `.github/workflows/scaffold.yml`.
//   node tools/ci-linux-plan.ts            the outputs `heavy` and `reason`
//   node tools/ci-linux-plan.ts scaffold   the output `scaffold`
//
// The heavy jobs run once per merge train, not once per pull request.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectPrChangedFiles, detectPushChangedFiles, githubApi, runGit } from './ci-github.ts';
import { type MainDecision, planMain, readMainWorkflowGreen } from './ci-main-plan.ts';

export const FAST_ONLY = 'fast checks only, the train runs the rest';

export interface CiEvent {
  readonly name: string;
  readonly repository: string;
  /** Of the pull request. */
  readonly headRepository?: string;
  readonly headBranch?: string;
}

export interface LinuxPlan {
  readonly heavy: boolean;
  readonly reason: string;
}

/** Branches of this repository whose pull requests run everything: merge trains, and the release pull request. */
const FULL_BRANCH = /^(?:train\/\d+|changeset-release\/main)$/;

export function isFullPullRequest({ repository, headRepository, headBranch }: CiEvent): boolean {
  // A fork may use the same branch names.
  return headRepository === repository && FULL_BRANCH.test(headBranch ?? '');
}

/** `main` is the answer of `planMain` for a push. */
export function planLinux(event: CiEvent, main?: MainDecision): LinuxPlan {
  if (event.name === 'pull_request') {
    return isFullPullRequest(event)
      ? { heavy: true, reason: `${event.headBranch} runs every job` }
      : { heavy: false, reason: FAST_ONLY };
  }
  if (event.name === 'push' && main) return { heavy: !main.skip, reason: main.reason };
  return { heavy: true, reason: `${event.name} runs every job` };
}

/** Files that no template, no packed package and no tool of the scaffold check reads. Any other file runs it. */
const NOT_IN_SCAFFOLD =
  /^(?:docs|examples|native\/(?:android|uikit|uikit-tests|rust\/apple)|tests\/e2e|\.changeset|\.agents|\.claude)\/|^[^/]+\.md$/;

export function needsScaffold(
  event: CiEvent,
  changedFiles: readonly string[] | null,
  previousMainGreen = false,
): boolean {
  if ((event.name !== 'pull_request' && event.name !== 'push') || isFullPullRequest(event) || !changedFiles?.length) {
    return true;
  }
  if (event.name === 'push' && !previousMainGreen) return true;
  return changedFiles.some((file) => !NOT_IN_SCAFFOLD.test(file));
}

async function main(only: string | undefined): Promise<void> {
  const event: CiEvent = {
    name: process.env.GITHUB_EVENT_NAME ?? '',
    repository: process.env.GITHUB_REPOSITORY ?? '',
    headRepository: process.env.PR_HEAD_REPOSITORY,
    headBranch: process.env.GITHUB_HEAD_REF,
  };
  let output: string;
  if (only === 'scaffold') {
    const before = process.env.PUSH_BEFORE;
    const changed =
      event.name === 'push' ? detectPushChangedFiles(runGit, before) : detectPrChangedFiles(runGit);
    let previousMainGreen = false;
    if (event.name === 'push' && changed?.length && changed.every((file) => NOT_IN_SCAFFOLD.test(file))) {
      try {
        const baseRef = before?.trim() || 'HEAD^1';
        const baseSha = runGit(['rev-parse', baseRef]).trim();
        previousMainGreen = await readMainWorkflowGreen(githubApi(event.repository), event.repository, 'scaffold.yml', baseSha);
      } catch {
        previousMainGreen = false;
      }
    }
    output = `scaffold=${needsScaffold(event, changed, previousMainGreen)}\n`;
  } else {
    const { repository } = event;
    const main =
      event.name === 'push'
        ? await planMain({ repository, git: runGit, api: githubApi(repository), before: process.env.PUSH_BEFORE })
        : undefined;
    const { heavy, reason } = planLinux(event, main);
    output = `heavy=${heavy}\nreason=${reason.replaceAll('\n', ' ')}\n`;
  }
  process.stdout.write(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv[2]);
