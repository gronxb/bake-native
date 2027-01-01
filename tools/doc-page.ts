#!/usr/bin/env node
// The mechanical gate of the one-page doc harness (.agents/skills/doc-page):
//   - Internal engineering docs (`docs/design/*.md`): one page, fixed section order, skimmable
//     prose, and a checkable Expected result proof table.
//   - Public website docs (`docs/content/docs/**/*.mdx` or `--public`): visual-first, scannable
//     prose, frontmatter title (no duplicate H1), narrow readable tables, and no raw internal
//     Expected result CLI proof tables.
//   node tools/doc-page.ts [--public] <doc.md|doc.mdx> [...]
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AVAILABILITY_MESSAGE,
  DEMO_MESSAGE,
  demos,
  hasAvailability,
  needsAvailability,
  needsDemo,
  publicSlug,
  sidebarCategory,
  withoutCode,
} from './doc-evidence.ts';

/** The fixed sections for internal engineering docs, in order. */
export const SECTIONS = [
  { name: 'Problem', optional: false },
  { name: 'Decision', optional: false },
  { name: 'Alternatives', optional: true },
  { name: 'Expected result', optional: false },
  { name: 'Not doing', optional: true },
  { name: 'Risks', optional: true },
];

export const LIMITS = {
  /** Non-blank lines after the title: about one printed page (internal design docs). */
  lines: 90,
  /** Prose words (code, tables, front matter, JSX excluded) for internal design docs. */
  proseWords: 500,
  /** Non-code, non-JSX content lines cap for public website docs (keeps prose tight without penalizing multi-line code or demos). */
  publicContentLines: 180,
  /** Prose words cap for public concept docs. */
  publicProseWords: 650,
  /** Prose words cap for multi-section public guide docs. */
  publicGuideProseWords: 950,
  /** Max characters in an inline code span inside a public Markdown table cell. */
  publicTableCode: 90,
  /** Words in the TL;DR. */
  tldrWords: 45,
  /** Words in one sentence of prose (GOV.UK's cap). */
  sentenceWords: 25,
  /** Sentences in one paragraph. */
  paragraphSentences: 3,
  /** Lines in the Problem section. */
  problemLines: 6,
  /** Expected-result rows: at least one, at most this many. */
  proofRows: 8,
};

/** Filler a skimming reader pays for and gets nothing back. Lower case, matched on word bounds. */
export const FILLER = [
  'it is important to note',
  'it should be noted',
  'note that',
  'in order to',
  'basically',
  'essentially',
  'simply',
  'very',
  'really',
  'leverage',
  'utilize',
  'robust',
  'seamless',
  'comprehensive',
  'as mentioned',
  'needless to say',
];

/** Placeholders that mean the doc is not done. */
export const UNFINISHED = /\b(TODO|TBD|FIXME|XXX)\b|<[A-Za-z][^<>\n]*>|\.\.\.\s*$/;

/** Standalone MDX/JSX component or HTML disclosure tags (not template placeholders). */
const JSX_TAG =
  /^\s*<\/?(?:[A-Z][A-Za-z0-9]*|details|summary)(?:\s+[a-zA-Z0-9_-]+(?:=(?:"[^"]*"|'[^']*'|\{[^}]*\}))?)*\s*\/?>\s*$/;

/** MDX component line that adds visual hierarchy (diagrams, charts, callouts, tabs, steps, cards). */
const VISUAL_JSX = /^\s*<(?:[A-Z][A-Za-z0-9]*(?:Diagram|Chart|Card|Cards|Callout|Tabs|Steps|Banner|Preview|Showcase)|Callout|Tabs|Steps|Cards)\b/;

const PROOF_HEAD = ['#', 'check', 'how', 'expect', 'seen'];

export const isPublicDocPath = (file) => /(?:^|[\\/])docs[\\/]content[\\/]docs[\\/].*\.mdx$/i.test(file);
export const isPublicGuidePath = (file) => /(?:^|[\\/])docs[\\/]content[\\/]docs[\\/](?:guides|modules)[\\/].*\.mdx$/i.test(file);

export interface LintOptions {
  kind?: 'design' | 'public';
  guide?: boolean;
  availability?: boolean;
  demo?: boolean;
}

/** @returns {{ line: number, rule: string, message: string }[]} */
export function lintDoc(text, options: LintOptions = {}) {
  const kind = options.kind ?? 'design';
  const isPublic = kind === 'public';
  const isGuide = Boolean(options.guide);
  const findings = [];
  const add = (line, rule, message) => findings.push({ line, rule, message });
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  // What the page owes its reader (tools/doc-evidence.ts): where the feature runs, and how it looks.
  if (isPublic && (options.availability || options.demo)) {
    const prose = withoutCode(lines.join('\n'));
    if (options.availability && !hasAvailability(prose)) add(1, 'availability', AVAILABILITY_MESSAGE);
    const { videos, motions } = demos(prose);
    if (options.demo && videos.length + motions.length === 0) add(1, 'demo', DEMO_MESSAGE);
  }

  // Front matter and fences are not prose.
  let i = 0;
  let frontTitleLine = 0;
  if (lines[0] === '---') {
    i = lines.indexOf('---', 1) + 1;
    if (i === 0) {
      add(1, 'front-matter', 'front matter is not closed with ---');
    } else {
      for (let k = 1; k < i - 1; k++) {
        if (/^title:\s*\S/.test(lines[k])) {
          frontTitleLine = k + 1;
          break;
        }
      }
    }
  }
  const body = []; // { n, text, kind: 'prose'|'code'|'table'|'heading'|'blank'|'list'|'quote'|'jsx' }
  let fence = null;
  let inJsxTag = false;
  for (; i < lines.length; i++) {
    const t = lines[i];
    const n = i + 1;
    const open = t.match(/^\s*(```+|~~~+)/);
    if (fence) {
      body.push({ n, text: t, kind: 'code' });
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !t.trim().slice(open[1].length)) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      if (!t.trim().slice(open[1].length).trim()) add(n, 'fence', 'name the code block language (```sh, ```console, ```ts)');
      body.push({ n, text: t, kind: 'code' });
      continue;
    }
    if (inJsxTag) {
      body.push({ n, text: t, kind: 'jsx' });
      if (/\/?>\s*$/.test(t)) inJsxTag = false;
      continue;
    }
    if (/^\s*<[A-Z][A-Za-z0-9]*\b/.test(t) && !/\/?>\s*$/.test(t)) {
      inJsxTag = true;
      body.push({ n, text: t, kind: 'jsx' });
      continue;
    }
    const lineKind = !t.trim()
      ? 'blank'
      : /^#{1,6}\s/.test(t)
        ? 'heading'
        : /^\s*\|/.test(t)
          ? 'table'
          : /^\s*([-*+]|\d+[.)])\s/.test(t)
            ? 'list'
            : /^\s*>/.test(t)
              ? 'quote'
              : JSX_TAG.test(t) || /^\s*<summary>.*<\/summary>\s*$/.test(t)
                ? 'jsx'
                : 'prose';
    body.push({ n, text: t, kind: lineKind });
  }
  if (fence) add(lines.length, 'fence', 'a code fence is not closed');

  // Title: public MDX docs use frontmatter `title:`; internal docs start with "# Title" (or frontmatter `title:`).
  const first = body.find((l) => l.kind !== 'blank');
  let titleNode;
  let afterTitle;
  if (isPublic) {
    if (frontTitleLine === 0) {
      add(1, 'title', 'public MDX docs need frontmatter `title: ...` (no duplicate "# Title" in body)');
      return findings;
    }
    titleNode = { n: frontTitleLine, text: '', kind: 'heading' };
    afterTitle = body;
  } else if (frontTitleLine > 0) {
    titleNode = { n: frontTitleLine, text: '', kind: 'heading' };
    afterTitle = body;
  } else {
    if (!first || !/^# \S/.test(first.text)) {
      add(first?.n ?? 1, 'title', 'the doc starts with one "# Title" line');
      return findings;
    }
    titleNode = first;
    afterTitle = body.slice(body.indexOf(first) + 1);
  }

  const headings = body.filter((l) => l.kind === 'heading');
  for (const h of headings) {
    const level = h.text.match(/^#+/)[0].length;
    if (level === 1 && h !== titleNode) add(h.n, 'heading', 'only the title is an H1');
    if (level >= 4) add(h.n, 'heading', 'no H4 or deeper: keep the page scannable with two levels');
  }
  const h2 = headings.filter((h) => /^## /.test(h.text)).map((h) => ({ ...h, name: h.text.slice(3).trim() }));

  // Length budget: internal design docs cap all non-blank lines; public docs cap non-code/non-JSX
  // content lines so multi-line readable code (`// [!code ++]`), `<TypeTable>`, and per-preset demos
  // are never compressed into walls of minified code.
  const countedLines = isPublic
    ? afterTitle.filter((l) => l.kind !== 'blank' && l.kind !== 'code' && l.kind !== 'jsx').length
    : afterTitle.filter((l) => l.kind !== 'blank').length;
  const maxLines = isPublic ? LIMITS.publicContentLines : LIMITS.lines;
  if (countedLines > maxLines)
    add(
      titleNode.n,
      'one-page',
      isPublic
        ? `${countedLines} non-code lines (max ${maxLines}): tighten prose or split into two guides`
        : `${countedLines} non-blank lines (max ${maxLines}): tighten or split`,
    );

  if (isPublic) {
    // Public docs: visual-first, no raw internal Expected result CLI proof tables, no wide code in tables.
    for (const h of h2) {
      if (/^expected result$/i.test(h.name.replace(/\s*\[#.*\]$/, ''))) {
        add(h.n, 'public-proof', 'do not put an internal "## Expected result" CLI table on a public docs page; keep proofs in tests or docs/design/');
      }
    }
    for (const l of body) {
      if (l.kind !== 'table') continue;
      const cells = l.text.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().toLowerCase());
      if (PROOF_HEAD.every((c, k) => cells[k] === c)) {
        add(l.n, 'public-proof', 'do not put an internal proof table (| # | Check | How | Expect | Seen |) on a public docs page');
      }
      for (const m of l.text.matchAll(/`([^`]+)`/g)) {
        if (m[1].length > LIMITS.publicTableCode) {
          add(
            l.n,
            'table-code',
            `inline code in a table cell is ${m[1].length} chars (max ${LIMITS.publicTableCode}): wide scripts break readability; move to a fenced block or diagram`,
          );
        }
      }
    }
    if (isGuide) {
      if (!body.some((l) => l.kind === 'code')) {
        add(
          titleNode.n,
          'guide-code',
          'public guide docs must be code-first: include at least one fenced code block showing the usage directly',
        );
      }
    } else if (!body.some((l) => l.kind === 'jsx' && VISUAL_JSX.test(l.text))) {
      add(
        titleNode.n,
        'visual',
        'public docs must include at least one visual diagram, chart, or structured component (<...Diagram />, <...Chart />, <Callout>, <Tabs>, <Cards>)',
      );
    }
  } else {
    // Internal engineering docs: TL;DR right under the title, fixed sections in order, proof table.
    const tldrStart = afterTitle.find((l) => l.kind !== 'blank');
    if (!tldrStart || tldrStart.kind !== 'quote' || !/^>\s*\*\*TL;DR\*\*/.test(tldrStart.text)) {
      add(tldrStart?.n ?? titleNode.n, 'tldr', 'the line under the title is "> **TL;DR** <answer first>"');
    } else {
      const quote = [];
      for (const l of afterTitle.slice(afterTitle.indexOf(tldrStart))) {
        if (l.kind !== 'quote') break;
        quote.push(l.text.replace(/^\s*>\s?/, ''));
      }
      const words = countWords(quote.join(' ').replace(/\*\*TL;DR\*\*/, ''));
      if (words > LIMITS.tldrWords) add(tldrStart.n, 'tldr', `TL;DR is ${words} words (max ${LIMITS.tldrWords})`);
      if (words < 5) add(tldrStart.n, 'tldr', 'TL;DR is empty: state the answer, not the topic');
    }

    let at = 0;
    for (const h of h2) {
      const idx = SECTIONS.findIndex((s) => s.name.toLowerCase() === h.name.toLowerCase());
      if (idx < 0) {
        add(h.n, 'sections', `"## ${h.name}" is not a section (${SECTIONS.map((s) => s.name).join(', ')}); use ### under one`);
        continue;
      }
      if (idx < at) add(h.n, 'sections', `"## ${h.name}" is out of order (${SECTIONS.map((s) => s.name).join(' → ')})`);
      for (let k = at; k < idx; k++)
        if (!SECTIONS[k].optional && !h2.some((x) => x.name.toLowerCase() === SECTIONS[k].name.toLowerCase()))
          add(h.n, 'sections', `"## ${SECTIONS[k].name}" is missing before "## ${h.name}"`);
      at = Math.max(at, idx + 1);
    }
    for (const s of SECTIONS)
      if (!s.optional && !h2.some((x) => x.name.toLowerCase() === s.name.toLowerCase()))
        if (!findings.some((f) => f.rule === 'sections' && f.message.includes(`"## ${s.name}" is missing`)))
          add(titleNode.n, 'sections', `"## ${s.name}" is missing`);

    const section = (name) => {
      const h = h2.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!h) return [];
      const from = body.findIndex((l) => l.n === h.n) + 1;
      const to = body.findIndex((l, k) => k >= from && /^## /.test(l.text));
      return body.slice(from, to < 0 ? body.length : to);
    };

    const problem = section('Problem').filter((l) => l.kind !== 'blank');
    if (problem.length > LIMITS.problemLines)
      add(problem[0].n, 'problem', `Problem is ${problem.length} lines (max ${LIMITS.problemLines}): who hurts, how, why now`);

    // Expected result: a proof table | # | Check | How | Expect | Seen |, every row complete.
    const proof = section('Expected result');
    if (h2.some((h) => h.name.toLowerCase() === 'expected result')) {
      const table = proof.filter((l) => l.kind === 'table');
      const cells = (l) => l.text.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
      const head = table[0] && cells(table[0]).map((c) => c.toLowerCase());
      const at0 = table[0]?.n ?? proof.find((l) => l.kind !== 'blank')?.n ?? titleNode.n;
      if (!head || PROOF_HEAD.some((c, k) => head[k] !== c)) {
        add(at0, 'proof', 'Expected result needs a table | # | Check | How | Expect | Seen |');
      } else {
        const rows = table.slice(2).map((l) => ({ n: l.n, c: cells(l) }));
        if (rows.length === 0) add(at0, 'proof', 'the proof table has no rows');
        if (rows.length > LIMITS.proofRows) add(at0, 'proof', `${rows.length} proof rows (max ${LIMITS.proofRows}): keep the ones that would catch a failure`);
        for (const r of rows) {
          const [id, check, how, expect, seen] = r.c;
          if (!/^E\d+$/.test(id ?? '')) add(r.n, 'proof', `row id "${id}" is not E1, E2, ...`);
          if (!check) add(r.n, 'proof', 'Check is empty: what is being proven');
          if (!how || !/`[^`]+`|\[[^\]]+\]\([^)]+\)/.test(how))
            add(r.n, 'proof', 'How must be a `command`, a `file:line`, or a [link] someone can rerun');
          if (!expect || expect.length < 3) add(r.n, 'proof', 'Expect is empty: the exact output, value or screen that means pass');
          if (expect && /\b(works|should work|is correct|as expected|fine|ok)\b/i.test(expect) && !/`/.test(expect))
            add(r.n, 'proof', `Expect "${expect}" cannot fail: name the exact output, number or state`);
          if (!seen || !/^(✅|❌|⏳)/.test(seen))
            add(r.n, 'proof', 'Seen is ✅ <date or run> (observed), ❌ <what happened> or ⏳ (not run yet)');
        }
      }
    }
  }

  // Prose: short sentences, short paragraphs, no filler, nothing unfinished.
  const prose = body.filter((l) => l.kind === 'prose' || l.kind === 'list' || l.kind === 'quote');
  let words = 0;
  for (const l of prose) {
    const plain = stripInline(l.text);
    words += countWords(plain);
    for (const s of sentences(plain)) {
      const w = countWords(s);
      if (w > LIMITS.sentenceWords) add(l.n, 'sentence', `a ${w}-word sentence (max ${LIMITS.sentenceWords}): split it or make it a list`);
    }
    const lower = ` ${plain.toLowerCase()} `;
    for (const f of FILLER)
      if (new RegExp(`[^a-z]${f.replace(/ /g, '\\s+')}[^a-z]`).test(lower)) add(l.n, 'filler', `"${f}": cut it`);
  }
  for (const l of body)
    if (l.kind !== 'code' && l.kind !== 'jsx' && UNFINISHED.test(l.text.replace(/`[^`]*`/g, '')))
      add(l.n, 'unfinished', 'a placeholder (TODO, TBD, <...>) is left in');
  const maxProse = isPublic ? (isGuide ? LIMITS.publicGuideProseWords : LIMITS.publicProseWords) : LIMITS.proseWords;
  if (words > maxProse) add(titleNode.n, 'prose', `${words} words of prose (max ${maxProse}): turn lists of facts into tables or diagrams`);

  // Paragraphs: consecutive prose lines.
  let para = [];
  const flush = () => {
    if (para.length) {
      const count = sentences(stripInline(para.map((l) => l.text).join(' '))).length;
      if (count > LIMITS.paragraphSentences)
        add(para[0].n, 'paragraph', `a ${count}-sentence paragraph (max ${LIMITS.paragraphSentences}): one idea per paragraph`);
    }
    para = [];
  };
  for (const l of body) (l.kind === 'prose' ? para.push(l) : flush());
  flush();

  return findings.sort((a, b) => a.line - b.line);
}

const stripInline = (t) =>
  t
    .replace(/^\s*(>\s?)+/, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/, '')
    .replace(/`[^`]*`/g, 'CODE')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_]{1,2}/g, '');

/** Sentence split on . ! ? (and the Korean/CJK full stop) followed by space or end. */
const sentences = (t) =>
  t
    .split(/(?<=[.!?。])\s+(?=\S)/)
    .map((s) => s.trim())
    .filter((s) => countWords(s) > 0);

/** Words: Latin/Hangul runs; a CJK ideograph counts as one word each. */
export const countWords = (t) => (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** Which evidence rules a file in the public docs tree owes, from its place in the sidebar. */
function evidenceOwed(file) {
  const slug = publicSlug(resolve(file));
  const sidebar = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/content/docs/meta.json');
  if (!slug || !existsSync(sidebar)) return {};
  const { pages = [] } = JSON.parse(readFileSync(sidebar, 'utf8'));
  return { availability: needsAvailability(slug), demo: needsDemo(sidebarCategory(pages, slug)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const forcePublic = args.includes('--public');
  const files = args.filter((a) => a !== '--public');
  if (files.length === 0) {
    console.error('usage: node tools/doc-page.ts [--public] <doc.md|doc.mdx> [...]');
    process.exit(2);
  }
  let failed = 0;
  for (const file of files) {
    const kind = forcePublic || isPublicDocPath(file) ? 'public' : 'design';
    const guide = isPublicGuidePath(file);
    const findings = lintDoc(readFileSync(file, 'utf8'), { kind, guide, ...evidenceOwed(file) });
    if (findings.length === 0) {
      console.log(`doc-page: ${file} passes (${kind})`);
      continue;
    }
    failed++;
    for (const f of findings) console.error(`${file}:${f.line}: [${f.rule}] ${f.message}`);
  }
  if (failed) {
    console.error(`\ndoc-page: ${failed} of ${files.length} doc(s) fail. Fix them before the critic review.`);
    process.exit(1);
  }
}
