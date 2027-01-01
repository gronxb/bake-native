// The one-page doc gate (tools/doc-page.ts): the template's worked example passes, and every rule
// rejects the doc it exists to reject.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'vitest';
import { isPublicDocPath, isPublicGuidePath, type LintOptions, lintDoc } from './doc-page.ts';

const example = readFileSync(new URL('../.agents/skills/doc-page/example.md', import.meta.url), 'utf8');
const rules = (text, opts?: LintOptions) => [...new Set(lintDoc(text, opts).map((f) => f.rule))].sort();

test('the worked example passes', () => {
  assert.deepEqual(lintDoc(example), []);
});

test('the template is the example with its content taken out, so it fails only as unfinished', () => {
  const template = readFileSync(new URL('../.agents/skills/doc-page/template.md', import.meta.url), 'utf8');
  assert.ok(lintDoc(template).length > 0);
  assert.ok(lintDoc(template).every((f) => ['unfinished', 'tldr', 'proof'].includes(f.rule)), JSON.stringify(lintDoc(template)));
});

test('a missing TL;DR, a missing section and a section out of order are each caught', () => {
  assert.deepEqual(rules(example.replace(/^> \*\*TL;DR\*\*.*$/m, 'Intro.')), ['tldr']);
  assert.deepEqual(rules(example.replace(/^## Problem\n/m, '## Context\n')), ['sections']);
  const swapped = example.replace('## Not doing', '## TMP').replace('## Risks', '## Not doing').replace('## TMP', '## Risks');
  assert.deepEqual(rules(swapped), ['sections']);
});

test('a proof that cannot fail is rejected', () => {
  const row = example.match(/^\| E1 .*$/m)[0];
  const cells = row.split('|');
  cells[4] = ' works ';
  assert.deepEqual(rules(example.replace(row, cells.join('|'))), ['proof']);
  cells[4] = ' `exit 0` ';
  cells[3] = ' run the tests ';
  assert.deepEqual(rules(example.replace(row, cells.join('|'))), ['proof']);
  cells[3] = ' `pnpm test` ';
  cells[5] = ' yes ';
  assert.deepEqual(rules(example.replace(row, cells.join('|'))), ['proof']);
});

test('a proof table with no rows or the wrong columns is rejected', () => {
  const noRows = example.replace(/^\| E\d+ .*\n/gm, '');
  assert.deepEqual(rules(noRows), ['proof']);
  assert.deepEqual(rules(example.replace('| Seen |', '| Status |')), ['proof']);
});

test('long sentences, long paragraphs, filler and placeholders are caught', () => {
  const long = `${Array.from({ length: 26 }, (_, k) => `w${k}`).join(' ')}.`;
  assert.deepEqual(rules(example.replace('## Decision\n', `## Decision\n\n${long}\n`)), ['sentence']);
  assert.deepEqual(rules(example.replace('## Decision\n', '## Decision\n\nOne. Two. Three. Four.\n')), ['paragraph']);
  assert.deepEqual(rules(example.replace('## Decision\n', '## Decision\n\nWe use it in order to win.\n')), ['filler']);
  assert.deepEqual(rules(example.replace('## Decision\n', '## Decision\n\nOwner: TBD.\n')), ['unfinished']);
});

test('a doc longer than a page is rejected', () => {
  const padding = Array.from({ length: 100 }, (_, k) => `- item ${k}`).join('\n');
  assert.ok(rules(example.replace('## Not doing\n', `## Not doing\n\n${padding}\n`)).includes('one-page'));
});

test('Korean prose is measured in words too', () => {
  const ko = `${Array.from({ length: 26 }, () => '문장').join(' ')}다.`;
  assert.deepEqual(rules(example.replace('## Decision\n', `## Decision\n\n${ko}\n`)), ['sentence']);
});

test('a code block without a language is caught', () => {
  assert.deepEqual(rules(example.replace('## Decision\n', '## Decision\n\n```\nls\n```\n')), ['fence']);
});

test('code blocks and tables are not prose', () => {
  const code = `\`\`\`sh\n${Array.from({ length: 40 }, () => 'very very very long line in order to').join(' ')}. TODO\n\`\`\``;
  assert.deepEqual(rules(example.replace('## Decision\n', `## Decision\n\n${code}\n`)), []);
});

test('MDX docs use frontmatter title and standalone JSX components cleanly', () => {
  const mdx = `---\ntitle: One-page doc harness\ndescription: Summary.\n---\n\n${example.replace(/^# .*\n+/, '')}`;
  assert.deepEqual(lintDoc(mdx), []);
  assert.deepEqual(lintDoc(mdx.replace('## Decision\n', '## Decision\n\n<ResumabilityChart />\n')), []);
  assert.deepEqual(rules(mdx.replace('> **TL;DR**', '# Duplicate\n\n> **TL;DR**')), ['heading', 'tldr']);
});

test('public website MDX docs require visuals and reject internal proof tables or wide table scripts', () => {
  assert.equal(isPublicDocPath('docs/content/docs/concepts/resumability.mdx'), true);
  assert.equal(isPublicDocPath('docs/design/resumable-lazy-chunks.md'), false);
  const pub = [
    '---',
    'title: Resumability',
    'description: Load code only when touched.',
    '---',
    '',
    'BakeNative boots a tiny shell and loads local chunks on demand.',
    '',
    '<ResumabilityTimelineDiagram />',
    '',
    '## How it works',
    '',
    'Frame 0 paints before Hermes starts.',
  ].join('\n');
  assert.deepEqual(lintDoc(pub, { kind: 'public' }), []);
  assert.deepEqual(
    rules(pub.replace('<ResumabilityTimelineDiagram />\n', ''), { kind: 'public' }),
    ['visual'],
  );
  const withProof = `${pub}\n\n## Expected result\n\n| # | Check | How | Expect | Seen |\n|---|---|---|---|---|\n| E1 | ok | \`pnpm test\` | pass | ✅ |\n`;
  assert.deepEqual(rules(withProof, { kind: 'public' }), ['public-proof']);
  const wideCode = `${pub}\n\n| Col | Cmd |\n|---|---|\n| A | \`${'x'.repeat(95)}\` |\n`;
  assert.deepEqual(rules(wideCode, { kind: 'public' }), ['table-code']);
  assert.equal(isPublicGuidePath('docs/content/docs/guides/hydration.mdx'), true);
  assert.equal(isPublicGuidePath('docs/content/docs/concepts/resumability.mdx'), false);
  const proseGuide = '---\ntitle: Guide\ndescription: Short.\n---\n\n## Setup\n\nConfigure it in bake.config.ts.\n';
  assert.deepEqual(rules(proseGuide, { kind: 'public', guide: true }), ['guide-code']);
  assert.deepEqual(lintDoc(`${proseGuide}\n\`\`\`ts\nexport default {};\n\`\`\`\n`, { kind: 'public', guide: true }), []);

  // Multi-line readable code blocks and JSX tabs/demos do not trigger one-page in public guide mode.
  const codeRichGuide = [
    '---',
    'title: Transitions',
    'description: Animate pushes.',
    '---',
    '',
    '## Fade',
    '',
    'Cross-fade between screens.',
    '',
    ...Array.from({ length: 12 }, (_, k) => [
      `### Preset ${k}`,
      '',
      '```ts',
      'router.push(\'/detail/$id\', {',
      '  params: { id },',
      '  transition: { // [!code ++]',
      `    template: 'preset${k}', // [!code ++]`,
      '    context: { duration: 300 }, // [!code ++]',
      '  }, // [!code ++]',
      '});',
      '```',
      '',
      '<Tabs items={[\'iOS\', \'Android\']}>',
      '<Tab value="iOS">',
      '<TeaserVideo video="gallery" />',
      '</Tab>',
      '<Tab value="Android">',
      '<TeaserVideo video="galleryAndroid" />',
      '</Tab>',
      '</Tabs>',
      '',
    ]).flat(),
  ].join('\n');
  assert.deepEqual(lintDoc(codeRichGuide, { kind: 'public', guide: true }), []);
});

test('a public page owes a platform statement, and a demo-category page owes a demo', () => {
  const page = (...lines) =>
    ['---', 'title: Sheet', '---', '', ...lines, '', '## Open it', '', 'Press **Open**.', '', '```ts', 'export default {};', '```', ''].join('\n');
  const owed: LintOptions = { kind: 'public', guide: true, availability: true, demo: true };
  assert.deepEqual(rules(page('A sheet slides up.'), owed), ['availability', 'demo']);
  assert.deepEqual(rules(page('<Availability scope="renderer" />'), owed), ['demo']);
  assert.deepEqual(rules(page('<Availability scope="renderer" />', '', '<TeaserVideo video="uiSheetIos" />'), owed), []);
  assert.deepEqual(rules(page('<Availability scope="core" />', '', '<HostEventsMotion />'), owed), []);
  // A tag inside a code example is not evidence, and a still diagram is not a demo.
  assert.deepEqual(rules(page('```mdx', '<Availability scope="core" />', '<TeaserVideo video="x" />', '```'), owed), ['availability', 'demo']);
  assert.deepEqual(rules(page('<Availability scope="core" />', '', '<StartupOrderDiagram />'), owed), ['demo']);
  // Pages outside the demo categories, and docs outside the public tree, owe neither.
  assert.deepEqual(rules(page('A sheet slides up.'), { kind: 'public', guide: true }), []);
});

test('every doc in docs/design passes, except the living state file a skill reads by section', () => {
  const root = new URL('../docs/design/', import.meta.url);
  const pages = readdirSync(root, { recursive: true })
    .map(String)
    .filter((p) => p.endsWith('.md') && p !== 'five-platform-parity-plan.md');
  assert.ok(pages.length > 10, String(pages.length));
  for (const p of pages) assert.deepEqual(lintDoc(readFileSync(new URL(p.replace(/\\/g, '/'), root), 'utf8')), [], p);
});

test('the Claude Code copy of the skill matches the shared one in .agents/skills, file for file', () => {
  const shared = new URL('../.agents/skills/doc-page/', import.meta.url);
  const claude = new URL('../.claude/skills/doc-page/', import.meta.url);
  const files = readdirSync(shared).sort();
  assert.deepEqual(readdirSync(claude).sort(), files);
  for (const f of files) assert.equal(readFileSync(new URL(f, claude), 'utf8'), readFileSync(new URL(f, shared), 'utf8'), f);
});
