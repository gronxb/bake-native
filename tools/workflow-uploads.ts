// The closed lists of what the workflows may upload and publish, and the check that keeps them to it (rule
// `workflow-upload-list` of tools/check-repo-rules.ts). Anyone signed in to GitHub can download an artifact of
// a public repository, so an upload distributes what is in it: a build with third-party code needs its
// complete notices first.
//
// The check reads one file at a time, as text. It cannot see a workflow on a branch that has no pull request.
// The searches for `gh release`, `npm publish` and `pkg-pr-new publish` are plain text matching in the workflow
// files: a command assembled from variables, or kept in a script that a workflow runs, gets past them.

export interface AllowedUpload {
  /** The workflow, from the repository root. */
  readonly workflow: string;
  /** `name:` of the artifact, as the workflow writes it. */
  readonly name: string;
  /** The lines of `path:`, as the workflow writes them. */
  readonly paths: readonly string[];
  /** The most days GitHub may keep it (`retention-days`). */
  readonly days: number;
  /** What it is for. */
  readonly why: string;
}

const RELEASE = '.github/workflows/release.yml';
const E2E = '.github/workflows/e2e.yml';

export const ALLOWED_UPLOADS: readonly AllowedUpload[] = [
  {
    workflow: RELEASE,
    name: 'android-runtime',
    paths: ['build/maven/'],
    days: 7,
    why: 'the Android runtime, which the publish job of the same run packs into the CLI; notices in the AAR',
  },
  {
    workflow: RELEASE,
    name: 'toolchain-${{ matrix.key }}',
    paths: [
      'packages/toolchain-${{ matrix.key }}/THIRD_PARTY_NOTICES.txt',
      'packages/toolchain-${{ matrix.key }}/bin/',
      'packages/toolchain-${{ matrix.key }}/apple/',
    ],
    days: 7,
    why: 'the tools of one host, with their notices, which the publish job of the same run packs',
  },
  {
    workflow: RELEASE,
    name: 'npm-tarballs',
    paths: ['out/release/'],
    days: 7,
    why: 'the packed npm packages of a release or a dry run, for inspection',
  },
  {
    workflow: '.github/workflows/android-abis.yml',
    name: 'android-abis',
    paths: ['out/'],
    days: 7,
    why: 'the AAR of a pull request and its size reports; notices in the AAR',
  },
  {
    workflow: '.github/workflows/parity.yml',
    name: 'apple-host-diagnostics',
    paths: ['${{ runner.temp }}/apple-host-diagnostics/', '${{ runner.temp }}/BakeNativeKitTests.xcresult/'],
    days: 14,
    why: 'simulator logs and test results of a failed run',
  },
  ...['web', 'windows', 'macos', 'ios', 'android'].map((target) => ({
    workflow: E2E,
    name: `e2e-${target}`,
    paths: ['tests/e2e/.e2e/'],
    days: 14,
    why: 'reports and screenshots of an E2E run',
  })),
];

/** The one workflow that puts package previews of a pull request on pkg.pr.new, a public server, and the packages. */
export const PACKAGE_PREVIEWS = {
  workflow: '.github/workflows/pkg-pr-new.yml',
  packages: [
    './packages/bundler-vite',
    './packages/compiler',
    './packages/codegen',
    './packages/debugger-frontend',
    './packages/plugin-rozenite',
    './packages/cli',
    './packages/create-bake-app',
    './packages/core',
    './packages/screens',
    './packages/react',
    './packages/octane',
    './packages/router-core',
    './packages/react-router',
    './packages/octane-router',
  ],
};

/** The workflows that may publish on npm. Both do it with tools/release/publish.ts, which writes the notices. */
export const NPM_PUBLISHERS: readonly string[] = [RELEASE, '.github/workflows/release-screens.yml'];

/** Every workflow that a list above names. */
export const LISTED_WORKFLOWS: readonly string[] = [
  ...new Set([...ALLOWED_UPLOADS.map((upload) => upload.workflow), PACKAGE_PREVIEWS.workflow, ...NPM_PUBLISHERS]),
];

export const UPLOAD_RULE = 'workflow-upload-list';
export const UPLOAD_FIX =
  'An upload can be downloaded by anyone signed in to GitHub. Do not upload a build with third-party code ' +
  'whose notices are not complete. List every other upload in ALLOWED_UPLOADS (tools/workflow-uploads.ts) with its ' +
  'paths, its days and one line why, and give the step the same `name`, `path` and `retention-days`. Only ' +
  `${RELEASE} creates a GitHub release, only NPM_PUBLISHERS publish on npm, and only the packages in ` +
  'PACKAGE_PREVIEWS go to pkg.pr.new.';

/** The files the check reads: workflows, and actions they call. */
const CI_FILE = /^\.github\/(?:workflows|actions)\/.+\.ya?ml$/;
const UPLOAD_ACTION = /^\s*(?:-\s+)?(['"]?)uses\1:\s*['"]?([\w.-]+\/[\w./-]*upload[\w./-]*artifact[\w./-]*)@/i;
const GH_RELEASE = /\bgh\s+release\s+(?:create|upload)\b/;
const NPM_PUBLISH = /\b(?:npm|pnpm|yarn)\s+(?:[\w-]+\s+|--?\S+\s+)*publish\b|\btools\/release\/publish\.ts\b/;
const PREVIEW = /\bpkg-pr-new(?:@\S+)?\s+publish\b/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isBlank = (line: string) => line.trim() === '' || line.trimStart().startsWith('#');
const unquote = (value: string) => {
  const text = value.trim();
  const quoted = /^(['"])(.*?)\1(?:\s+#.*)?$/.exec(text);
  return quoted ? quoted[2]! : text.replace(/\s+#.*$/, '');
};

/** The inputs under `with:` of the step that contains line `at`. A block value (`|`) keeps one entry per line. */
export function readStepInputs(lines: readonly string[], at: number): Map<string, string[]> {
  const inputs = new Map<string, string[]>();
  let start = at;
  while (start > 0 && (isBlank(lines[start]!) || !/^\s*-\s/.test(lines[start]!))) start--;
  const dash = indentOf(lines[start]!);
  let end = start + 1;
  while (end < lines.length && (isBlank(lines[end]!) || indentOf(lines[end]!) > dash)) end++;
  const step = lines.slice(start, end).filter((line) => !isBlank(line));

  const from = step.findIndex((line) => /^\s*(?:-\s+)?with:\s*(?:#.*)?$/.test(line));
  if (from < 0) return inputs;
  const withIndent = step[from]!.indexOf('with:');
  const body = step.slice(from + 1);
  const outside = body.findIndex((line) => indentOf(line) <= withIndent);
  const own = outside < 0 ? body : body.slice(0, outside);
  const keyIndent = own.length ? indentOf(own[0]!) : 0;
  let current: string[] = [];
  for (const line of own) {
    const key = indentOf(line) === keyIndent ? /^\s*([\w-]+):(.*)$/.exec(line) : null;
    if (!key) {
      current.push(line.trim());
      continue;
    }
    const value = unquote(key[2]!);
    current = value === '' || /^[|>][+-]?$/.test(value) ? [] : [value];
    inputs.set(key[1]!, current);
  }
  return inputs;
}

/** The words after `pkg-pr-new publish` in the command that starts on line `at`, over `\\` at line ends. */
function previewArguments(lines: readonly string[], at: number): string[] {
  let command = lines[at]!;
  for (let i = at + 1; /\\\s*$/.test(command) && i < lines.length; i++) {
    command = command.replace(/\\\s*$/, ' ') + lines[i]!;
  }
  const rest = command.slice(command.search(PREVIEW)).replace(PREVIEW, '');
  return rest
    .split(/\s#|[;&|]/)[0]!
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(unquote);
}

/** What is wrong with the `pkg-pr-new publish` on line `at`. `--pnpm` is the only option it may have. */
function previewProblems(file: string, lines: readonly string[], at: number, previews: typeof PACKAGE_PREVIEWS) {
  if (file !== previews.workflow) return [`only ${previews.workflow} runs pkg-pr-new publish`];
  const sent = previewArguments(lines, at).filter((word) => word !== '--pnpm');
  return [
    ...sent
      .filter((word) => !previews.packages.includes(word))
      .map((word) => `pkg-pr-new publishes "${word}", which is not listed in PACKAGE_PREVIEWS`),
    ...previews.packages
      .filter((path) => !sent.includes(path))
      .map((path) => `"${path}" is listed in PACKAGE_PREVIEWS, but pkg-pr-new does not publish it`),
  ];
}

/** What `file` uploads or publishes against the lists, and entries of the list for `file` that no step uses any more. */
export function findUploadViolations(
  file: string,
  text: string,
  allowed = ALLOWED_UPLOADS,
  previews = PACKAGE_PREVIEWS,
) {
  if (!CI_FILE.test(file)) return [];
  const out: { rule: string; line: number; column: number; match: string }[] = [];
  const report = (line: number, match: string) => out.push({ rule: UPLOAD_RULE, line, column: 1, match });
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const entries = allowed.filter((entry) => entry.workflow === file);
  const used = new Set<AllowedUpload>();

  lines.forEach((line, i) => {
    if (isBlank(line)) return;
    if (file !== RELEASE && GH_RELEASE.test(line)) report(i + 1, `${line.trim()}: only ${RELEASE} creates a release`);
    if (PREVIEW.test(line)) for (const problem of previewProblems(file, lines, i, previews)) report(i + 1, problem);
    else if (!NPM_PUBLISHERS.includes(file) && NPM_PUBLISH.test(line)) {
      report(i + 1, `${line.trim()}: only ${NPM_PUBLISHERS.join(' and ')} publish on npm`);
    }
    const action = UPLOAD_ACTION.exec(line)?.[2];
    if (!action) return;
    const inputs = readStepInputs(lines, i);
    const name = inputs.get('name')?.join(' ') ?? '';
    const entry = action === 'actions/upload-artifact' && entries.find((candidate) => candidate.name === name);
    if (!entry) {
      report(i + 1, `${action} uploads ${name ? `"${name}"` : 'an artifact without a name'}, which is not listed`);
      return;
    }
    used.add(entry);
    const paths = inputs.get('path') ?? [];
    if (paths.join('\n') !== entry.paths.join('\n')) {
      report(i + 1, `"${name}" uploads ${paths.join(', ') || 'no path'}, listed is ${entry.paths.join(', ')}`);
    }
    const days = inputs.get('retention-days')?.join(' ') ?? '';
    if (!/^[1-9]\d*$/.test(days)) report(i + 1, `"${name}" has no number of retention-days, listed is ${entry.days}`);
    else if (Number(days) > entry.days) report(i + 1, `"${name}" is kept ${days} days, listed is ${entry.days}`);
  });

  for (const entry of entries) {
    if (!used.has(entry)) report(1, `"${entry.name}" is listed in ALLOWED_UPLOADS, but no step uploads it`);
  }
  return out;
}
