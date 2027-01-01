#!/usr/bin/env node
// Decides if a CI run needs the heavy Linux jobs of `.github/workflows/parity.yml` (unit tests, catalog
// bundles, Android, web and docs), and if it needs `.github/workflows/scaffold.yml`.
//   node tools/ci-linux-plan.ts            the outputs `heavy` and `reason`, and one for each job of PLANNED_JOBS
//   node tools/ci-linux-plan.ts scaffold   the output `scaffold`
//
// The heavy jobs run once per merge train, not once per pull request.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAST_ONLY, PLANNED_JOBS } from './ci-gate.ts';
import { detectPrChangedFiles, detectPushChangedFiles, githubApi, runGit } from './ci-github.ts';
import { type MainDecision, planMain, readMainWorkflowGreen } from './ci-main-plan.ts';

export { FAST_ONLY };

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

/** For each planned job the files that it does not read. Any other file runs it: an unknown file too. */
const NOT_READ: Readonly<Record<string, readonly RegExp[]>> = {
  // The Android host and all that it is made of start it: these tests compile against it.
  'android-modules': [
    /^(?:\.changeset|\.agents|\.claude|\.styleseed|benchmarks|docs)\/|^[^/]+\.md$/,
    /^\.github\/(?!actions\/|workflows\/parity\.yml$)/,
    /^native\/(?:uikit|uikit-tests|rust\/apple)\//,
    /^native\/rust\/crates\/bake-(?:css-lint|host-gpui|text-windows|wasm)\/(?:src|tests)\//,
    /^native\/android\/bakenative\/src\/(?:test|androidTest|sharedTest)\//,
    /^examples\/(?!android-brownfield\/|brownfield-modules\.ts$)/,
    /^registry\/.*\.(?:rs|swift)$/,
    /^packages\/(?:bundler-vite|debugger-frontend|octane|octane-router|plugin-rozenite|react|react-router|router-core|screens|testing|testing-octane|testing-react|toolchain-[\w-]+)\//,
    /^(?:packages|tools)\/.*\.test\.[jt]sx?$/,
    /^tests\/(?!registry-modules\/)/,
  ],
  // Of the Rust crates only the sources are named, because every manifest is part of the workspace.
  windows: [
    /^(?:\.changeset|\.agents|\.claude|\.styleseed|benchmarks|examples)\/|^[^/]+\.md$/,
    /^docs\/(?!design\/list-place\/|public\/studio\/samples\/)/,
    /^\.github\/(?!actions\/|workflows\/parity\.yml$)/,
    /^native\/(?:android|uikit|uikit-tests|rust\/apple)\//,
    /^native\/rust\/crates\/bake-(?:host-android|text-android|wasm)\/(?:src|tests)\//,
    /^registry\/.*\.(?:kt|swift)$/,
    /^packages\/(?:create-bake-app|debugger-frontend|plugin-rozenite|router-core|react-router|octane-router|testing|testing-react|testing-octane)\//,
    /^(?:packages|tools)\/.*\.test\.[jt]sx?$/,
    /^tests\/(?!native-dialogs\/|page-visibility\/|modal-dialog\/|visual-viewport\/|native-programs\/desktop-issues\.test\.ts$|e2e\/parity5\/fonts\/|fixtures\/|locale\/|conformance\/|fail-closed\/css\/)/,
  ],
};

/** Whether a job of PLANNED_JOBS runs. `heavy` is the answer for the other jobs: without them it does not run either. */
export function needsJob(job: string, event: CiEvent, heavy: boolean, changedFiles: readonly string[] | null): boolean {
  if (!heavy || (event.name !== 'pull_request' && event.name !== 'push') || !changedFiles?.length) return heavy;
  return changedFiles.some((file) => !NOT_READ[job]!.some((rule) => rule.test(file)));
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
    const changed =
      event.name === 'push' ? detectPushChangedFiles(runGit, process.env.PUSH_BEFORE) : detectPrChangedFiles(runGit);
    const jobs = PLANNED_JOBS.map((job) => `${job}=${needsJob(job, event, heavy, changed)}\n`);
    output = `heavy=${heavy}\nreason=${reason.replaceAll('\n', ' ')}\n${jobs.join('')}`;
  }
  process.stdout.write(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv[2]);
