import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { findViolations, listEntriesWithoutFile, RULE_FIXES } from './check-repo-rules.ts';
import {
  ALLOWED_UPLOADS,
  findUploadViolations,
  LISTED_WORKFLOWS,
  readStepInputs,
  UPLOAD_RULE,
} from './workflow-uploads.ts';

const FILE = '.github/workflows/sizes.yml';
const allowed = [
  { workflow: FILE, name: 'sizes', paths: ['out/', 'more/a.txt'], days: 7, why: 'the sizes of a build' },
];
const good = `jobs:
  build:
    steps:
      - uses: actions/checkout@v4
        with:
          name: not-the-artifact
      # - uses: actions/upload-artifact@v4
      - name: Keep the sizes
        if: always()
        uses: actions/upload-artifact@v4 # pinned
        with:
          name: 'sizes'
          path: |
            out/
            more/a.txt
          retention-days: 7 # a week
          if-no-files-found: error
      - run: echo done
`;
const matches = (text: string, file = FILE) => findUploadViolations(file, text, allowed).map((v) => v.match);

describe('uploads against the list', () => {
  test('a listed upload passes, also with fewer days, CRLF and `uses` first', () => {
    assert.deepEqual(matches(good), []);
    assert.deepEqual(matches(good.replace('retention-days: 7', 'retention-days: 1')), []);
    assert.deepEqual(matches(good.replaceAll('\n', '\r\n')), []);
    const first = good.replace('- name: Keep the sizes\n        if: always()\n        uses:', '- uses:');
    assert.notEqual(first, good);
    assert.deepEqual(matches(first), []);
  });

  test.each([
    ['an upload that is not listed', "name: 'sizes'", 'name: libraries', /uploads "libraries", which is not listed/],
    ['an upload without a name', "          name: 'sizes'\n", '', /without a name, which is not listed/],
    ['another path', '            more/a.txt\n', '            native/\n', /uploads out\/, native\/, listed is/],
    ['no path', /          path: \|\n            out\/\n            more\/a.txt\n/, '', /uploads no path/],
    ['no days', '          retention-days: 7 # a week\n', '', /no number of retention-days, listed is 7/],
    ['0 days, which means the default', 'retention-days: 7', 'retention-days: 0', /no number of retention-days/],
    ['days from a variable', 'retention-days: 7', 'retention-days: ${{ inputs.days }}', /no number of/],
    ['more days than listed', 'retention-days: 7', 'retention-days: 8', /is kept 8 days, listed is 7/],
    ['another upload action', 'artifact@v4 # pinned', 'pages-artifact@v3', /not listed/],
    [
      'a listed name in another action',
      'uses: actions/upload-artifact@v4 # pinned',
      'uses: me/upload-artifact@v4',
      /not listed/,
    ],
    ['a release', 'run: echo done', 'run: gh release create v1 out/a.zip', /only .*release\.yml creates/],
    ['files for a release', 'run: echo done', 'run: gh  release upload v1 out/a.zip', /only .*release\.yml creates/],
  ])('fails on %s', (_, from, to, message) => {
    const text = good.replace(from, to);
    assert.notEqual(text, good);
    assert.match(matches(text)[0] ?? 'nothing found', message);
  });

  test('fails on an entry of the list that no step uses, and names the line of each problem', () => {
    const without = good.slice(0, good.indexOf('      - name: Keep the sizes'));
    assert.deepEqual(matches(without), ['"sizes" is listed in ALLOWED_UPLOADS, but no step uploads it']);
    const [violation] = findUploadViolations(FILE, good.replace('days: 7', 'days: 9'), allowed);
    assert.equal(violation?.line, 10);
  });

  test('reads actions too, and nothing outside .github', () => {
    assert.match(matches(good, '.github/actions/keep/action.yml')[0] ?? '', /not listed/);
    assert.deepEqual(matches(good, 'docs/example.yml'), []);
    assert.deepEqual(findUploadViolations('.github/workflows/release.yml', '- run: gh release create v1', []), []);
  });

  test('the Hermes release can publish only its archive', () => {
    const file = '.github/workflows/hermes.yml';
    const workflow = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.deepEqual(findUploadViolations(file, workflow), []);
    const extra = workflow.replace('hermes.tar.gz --target', 'hermes.tar.gz other.zip --target');
    assert.equal(findUploadViolations(file, extra).length, 1);
  });

  test('reads the inputs of one step only', () => {
    const lines = good.split('\n');
    const inputs = readStepInputs(
      lines,
      lines.findIndex((line) => line.includes('upload-artifact@v4 # pinned')),
    );
    assert.deepEqual([...inputs.keys()], ['name', 'path', 'retention-days', 'if-no-files-found']);
  });
});

describe('publishing', () => {
  const run = (command: string, file = FILE) =>
    findUploadViolations(file, `      - run: |\n          ${command}\n`, []).map((v) => v.match);

  test.each([
    ['package previews', 'pnpm exec pkg-pr-new publish --pnpm ./packages/a', /no workflow publishes package previews/],
    ['previews with a version', 'npx pkg-pr-new@0.0.95 publish ./packages/a', /no workflow publishes package previews/],
    ['npm publish', 'npm publish a.tgz --access public', /only .*release\.yml.* publish on npm/],
    ['npm stage publish', 'npm stage publish a.tgz', /publish on npm/],
    ['pnpm -r publish', 'pnpm -r publish', /publish on npm/],
    ['pnpm --filter publish', 'pnpm --filter a publish', /publish on npm/],
    ['the release script', 'node tools/release/publish.ts --publish', /publish on npm/],
  ])('fails on %s', (_, command, message) => {
    assert.match(run(command)[0] ?? 'nothing found', message);
  });

  test('the two release workflows may publish on npm, but no previews', () => {
    for (const name of ['release', 'release-screens']) {
      const file = `.github/workflows/${name}.yml`;
      assert.deepEqual(run('node tools/release/publish.ts --publish', file), []);
      assert.match(
        run('pnpm exec pkg-pr-new publish ./packages/a', file)[0] ?? '',
        /no workflow publishes package previews/,
      );
    }
  });

  test('building and packing is not publishing', () => {
    assert.deepEqual(run('pnpm build && npm pack ./packages/a'), []);
  });
});

describe('this repository', () => {
  const github = resolve(fileURLToPath(import.meta.url), '../../.github');
  test('every upload is listed, and the rule is part of the repository check', () => {
    for (const name of readdirSync(join(github, 'workflows'))) {
      const file = `.github/workflows/${name}`;
      assert.deepEqual(findUploadViolations(file, readFileSync(join(github, 'workflows', name), 'utf8')), [], file);
    }
    assert.deepEqual(
      findViolations(FILE, good).map((v) => v.rule),
      [UPLOAD_RULE],
    );
    assert.ok(RULE_FIXES.has(UPLOAD_RULE));
  });

  test('an entry for a workflow that is gone fails, and each entry says why it exists', () => {
    const gone = listEntriesWithoutFile([]).filter((v) => v.rule === UPLOAD_RULE);
    assert.deepEqual(gone.map((v) => v.file).sort(), [...LISTED_WORKFLOWS].sort());
    for (const upload of ALLOWED_UPLOADS) assert.ok(upload.why.length > 20 && upload.days <= 14, upload.name);
  });
});
