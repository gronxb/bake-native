#!/usr/bin/env node
// Category-level audit gate for public docs (docs/content/docs/meta.json):
// Checks sidebar structure, sequential guide hygiene, orphan/missing pages,
// low-level/raw CLI commands, stale claims, and Fumadocs component adoption.
//
// Usage:
//   node tools/doc-category.ts
//   node tools/doc-category.ts --category "Building Apps"
//   node tools/doc-category.ts --strict
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIssues } from './doc-install.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DOCS_DIR = join(ROOT, 'docs/content/docs');

interface Category {
  name: string;
  entries: string[];
  pages: string[];
}

interface Finding {
  severity: 'error' | 'warn';
  category: string;
  page: string;
  rule: string;
  message: string;
}

const FUMADOCS_COMPONENTS = [
  'Availability',
  'Steps',
  'Tabs',
  'FrameworkTabs',
  'CodeBlockTabs',
  'Files',
  'Callout',
  'Accordions',
  'Cards',
  'TypeTable',
  'Banner',
  'InlineTOC',
  'ImageZoom',
] as const;

const COMPONENT_REGEX = new RegExp(`<(${FUMADOCS_COMPONENTS.join('|')})\\b`, 'g');

function readJson(file: string): { title?: string; pages?: string[] } {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function resolvePageSlug(baseDir: string, entry: string): string | null {
  if (entry.startsWith('---') && entry.endsWith('---')) return null;
  if (/^\[/.test(entry)) return null; // external/custom sidebar link
  const normalized = posix.normalize(baseDir ? posix.join(baseDir, entry) : entry);
  return normalized.replace(/^\.\//, '');
}

function expandFolder(slug: string): string[] {
  const folderMeta = join(DOCS_DIR, slug, 'meta.json');
  if (!existsSync(folderMeta)) return [];
  const meta = readJson(folderMeta);
  const out: string[] = [];
  for (const entry of meta.pages ?? []) {
    const resolved = resolvePageSlug(slug, entry);
    if (!resolved) continue;
    const subMeta = join(DOCS_DIR, resolved, 'meta.json');
    if (existsSync(subMeta)) out.push(...expandFolder(resolved));
    else out.push(resolved);
  }
  return out;
}

function parseCategories(): Category[] {
  const rootMeta = readJson(join(DOCS_DIR, 'meta.json'));
  const categories: Category[] = [];
  let current: Category = { name: 'Root', entries: [], pages: [] };

  for (const entry of rootMeta.pages ?? []) {
    const sep = entry.match(/^---(?:\[[^\]]+\])?(.+?)---$/);
    if (sep) {
      if (current.entries.length > 0) categories.push(current);
      current = { name: sep[1].trim(), entries: [], pages: [] };
      continue;
    }
    current.entries.push(entry);
    const resolved = resolvePageSlug('', entry);
    if (!resolved) continue;
    const folderMeta = join(DOCS_DIR, resolved, 'meta.json');
    if (existsSync(folderMeta)) {
      current.pages.push(...expandFolder(resolved));
    } else {
      current.pages.push(resolved);
    }
  }
  if (current.entries.length > 0) categories.push(current);
  return categories;
}

function listAllMdxSlugs(dir = DOCS_DIR, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listAllMdxSlugs(full, prefix ? `${prefix}/${entry.name}` : entry.name));
    } else if (entry.name.endsWith('.mdx')) {
      const slug = (prefix ? `${prefix}/${entry.name}` : entry.name).replace(/\.mdx$/, '');
      out.push(slug);
    }
  }
  return out.sort();
}

const anchorCache = new Map<string, Set<string>>();

interface VideoAsset {
  src: string;
  poster: string;
}

let videoRegistryCache: Map<string, VideoAsset> | null = null;

function getVideoRegistry(): Map<string, VideoAsset> {
  if (videoRegistryCache) return videoRegistryCache;
  const map = new Map<string, VideoAsset>();
  const filePath = join(ROOT, 'docs/src/components/teaser-video.tsx');
  if (existsSync(filePath)) {
    const raw = readFileSync(filePath, 'utf8');
    const entryRe = /\b([A-Za-z0-9_]+):\s*\{\s*src:\s*'([^']+)',\s*poster:\s*'([^']+)'/g;
    for (const m of raw.matchAll(entryRe)) {
      map.set(m[1], { src: m[2], poster: m[3] });
    }
  }
  videoRegistryCache = map;
  return map;
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function getPageAnchors(slug: string): Set<string> {
  const cached = anchorCache.get(slug);
  if (cached) return cached;
  const set = new Set<string>();
  const filePath = join(DOCS_DIR, `${slug}.mdx`);
  if (existsSync(filePath)) {
    const raw = readFileSync(filePath, 'utf8');
    let inFence = false;
    for (const line of raw.split('\n')) {
      if (line.trim().startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const heading = line.match(/^#{1,6}\s+(.+?)\s*$/);
      if (heading) {
        const custom = heading[1].match(/\[#([^\]]+)\]\s*$/);
        if (custom) set.add(custom[1].toLowerCase());
        const clean = heading[1].replace(/\s*\[#[^\]]+\]\s*$/, '');
        set.add(slugifyHeading(clean));
      }
      const idAttr = line.match(/\bid="([^"]+)"/);
      if (idAttr) set.add(idAttr[1].toLowerCase());
    }
  }
  anchorCache.set(slug, set);
  return set;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'your', 'that', 'this', 'how', 'app', 'apps',
  'bakenative', 'bake', 'native', 'ios', 'android', 'web', 'macos', 'windows', 'guide', 'use', 'using',
]);

function titleTokens(slug: string): Set<string> {
  const filePath = join(DOCS_DIR, `${slug}.mdx`);
  if (!existsSync(filePath)) return new Set();
  const raw = readFileSync(filePath, 'utf8');
  const title = raw.match(/^title:\s*(.+)$/m)?.[1] ?? slug;
  const words = title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  return new Set(words);
}

function auditPage(category: string, slug: string, allSlugs: Set<string>): { findings: Finding[]; components: Set<string> } {
  const findings: Finding[] = [];
  const components = new Set<string>();
  const filePath = join(DOCS_DIR, `${slug}.mdx`);
  if (!existsSync(filePath)) {
    findings.push({ severity: 'error', category, page: slug, rule: 'missing-file', message: `meta.json references missing file ${slug}.mdx` });
    return { findings, components };
  }

  const raw = readFileSync(filePath, 'utf8');
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) {
    findings.push({ severity: 'error', category, page: slug, rule: 'frontmatter', message: 'missing frontmatter' });
  } else {
    if (!/^title:\s*\S/m.test(fmMatch[1])) {
      findings.push({ severity: 'error', category, page: slug, rule: 'frontmatter', message: 'missing title in frontmatter' });
    }
    if (!/^description:\s*\S/m.test(fmMatch[1])) {
      findings.push({ severity: 'warn', category, page: slug, rule: 'frontmatter', message: 'missing description in frontmatter' });
    }
  }

  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
  for (const match of body.matchAll(COMPONENT_REGEX)) {
    components.add(match[1]);
  }
  if (/```(?:npm|package-install)\b/.test(body)) {
    components.add('CodeBlockTabs');
  }

  // Flag raw/low-level CLI flag soup in user-facing pages (skip Reference synopses)
  if (category !== 'Reference' && /create bake-app\s+\S+.*--template\b.*--renderer\b/i.test(body)) {
    findings.push({
      severity: 'error',
      category,
      page: slug,
      rule: 'low-level-cli',
      message: 'verbose create bake-app flag soup; prefer clean interactive `create bake-app my-app` with package-manager Tabs',
    });
  }

  // Flag stale global install or stale react-native auto-alias claims
  if (/npm install -g @bake-native\/(react|octane)/.test(body)) {
    findings.push({
      severity: 'error',
      category,
      page: slug,
      rule: 'stale-fact',
      message: 'stale global CLI install (`@bake-native/react|octane`); the CLI lives in `bake-native`',
    });
  }
  if (/automatically aliases? ['"`]?react-native['"`]?|with an automatic ['"`]?react-native['"`]? alias/i.test(body)) {
    findings.push({
      severity: 'error',
      category,
      page: slug,
      rule: 'stale-fact',
      message: 'stale claim that `react-native` is automatically aliased; import from `@bake-native/react` or `@bake-native/octane`',
    });
  }

  for (const message of installIssues(body)) {
    findings.push({ severity: 'error', category, page: slug, rule: 'package-install', message });
  }

  // Flag monorepo-internal paths/commands that external readers do not have
  const isContributorDoc = slug === 'installation' || category === 'Reference';
  if (!isContributorDoc) {
    // Strip <Accordion> blocks (where optional source-checkout instructions are allowed)
    const visibleBody = body.replace(/<Accordion\b[\s\S]*?<\/Accordion>/g, '');
    if (/cargo run\s+--manifest-path|native\/rust\/Cargo\.toml/.test(visibleBody)) {
      findings.push({
        severity: 'error',
        category,
        page: slug,
        rule: 'monorepo-internal',
        message: 'exposes monorepo-only `cargo run --manifest-path ...` command; use `bake dev --target mac|windows` or tuck source-checkout commands into <Accordion>',
      });
    }
    if (/--root\s+examples\/|node\s+tests\/e2e\//.test(visibleBody)) {
      findings.push({
        severity: 'warn',
        category,
        page: slug,
        rule: 'monorepo-internal',
        message: 'references repo-internal `examples/` or `tests/e2e/` path that external readers do not have unless cloning the repo',
      });
    }
  }

  // Flag raw `pnpm exec bake ` on public pages
  if (/pnpm exec bake\b/.test(body)) {
    findings.push({
      severity: 'warn',
      category,
      page: slug,
      rule: 'low-level-cli',
      message: 'uses verbose `pnpm exec bake ...`; prefer `bake ...` or scaffolded scripts (`pnpm dev`, `pnpm ios`, `pnpm build`)',
    });
  }

  // Flag ASCII directory trees inside fenced code blocks (should use <Files>)
  const codeBlocks = [...body.matchAll(/```(?:text|txt|sh|bash|)?\n([\s\S]*?)```/g)];
  for (const block of codeBlocks) {
    if (/[├└]──/.test(block[1]) || (/^dist\/\n\s+(?:web|ios|android|mac)\//m.test(block[1]))) {
      findings.push({
        severity: 'warn',
        category,
        page: slug,
        rule: 'use-fumadocs-files',
        message: 'ASCII directory tree in code block; prefer Fumadocs `<Files><Folder><File /></Folder></Files>`',
      });
      break;
    }
  }

  // Cards use href rather than Markdown link syntax. Check same-page jumps too.
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '');
  const links = /(?:\]\(|\bhref=["'])(\/docs(?:\/[^)#\s"']*)?)?(?:#([^)"'\s]+))?(?=[)"'])/g;
  for (const match of prose.matchAll(links)) {
    const [, path, anchor] = match;
    if (!path && !anchor) continue;
    const href = path?.replace(/\/+$/, '');
    const targetSlug = !href ? slug : href === '/docs' ? 'index' : href.slice('/docs/'.length);
    if (!allSlugs.has(targetSlug)) {
      findings.push({
        severity: 'error',
        category,
        page: slug,
        rule: 'broken-link',
        message: `internal link ${href} does not match any page`,
      });
    } else if (anchor) {
      const targetAnchors = getPageAnchors(targetSlug);
      if (!targetAnchors.has(anchor.toLowerCase())) {
        findings.push({
          severity: 'warn',
          category,
          page: slug,
          rule: 'broken-anchor',
          message: `anchor #${anchor} not found in ${targetSlug}.mdx`,
        });
      }
    }
  }

  const featureGuide = category === 'Building Apps' || category === 'Navigation' || category === 'Existing Apps';
  const apiReference = category === 'Reference' && !['reference/support', 'reference/glossary'].includes(slug);
  const needsSupport = featureGuide || apiReference || slug.startsWith('modules/') ||
    ['guides/native-modules', 'guides/run-mobile', 'guides/desktop'].includes(slug);
  if (needsSupport && !/^<Availability (?:module|scope)="/m.test(prose)) {
    findings.push({
      severity: 'error', category, page: slug, rule: 'missing-availability',
      message: 'Show platforms and the documented version with <Availability /> before the example.',
    });
  }

  const screenshots = [...prose.matchAll(/!\[([^\]]*)\]\((\/(?:images|showcase)\/[^)\s]+)\)/g)];
  for (const [, alt, url] of screenshots) {
    if (!alt.trim() || !existsSync(join(ROOT, 'docs/public', url))) {
      findings.push({
        severity: 'error', category, page: slug, rule: 'invalid-screenshot',
        message: `check the image and its alt text: ${url}`,
      });
    }
  }
  const videos = [...prose.matchAll(/<TeaserVideo\b[^>]*\bvideo="([^"]+)"/g)];
  const videoRegistry = getVideoRegistry();
  let verifiedVideos = 0;
  for (const [, key] of videos) {
    const asset = videoRegistry.get(key);
    if (!asset || !existsSync(join(ROOT, 'docs/public', asset.src)) || !existsSync(join(ROOT, 'docs/public', asset.poster))) {
      findings.push({
        severity: 'error', category, page: slug, rule: 'invalid-video',
        message: `check TeaserVideo "${key}" and its video/poster files in docs/public/`,
      });
    } else {
      verifiedVideos++;
    }
  }
  if ((category === 'Building Apps' || category === 'Navigation') && screenshots.length === 0 && verifiedVideos === 0) {
    findings.push({
      severity: 'error', category, page: slug, rule: 'missing-screenshot',
      message: 'Include a real screenshot or recorded <TeaserVideo> demo of this guide’s example.',
    });
  }

  for (const block of body.matchAll(/^```(sh|bash|shell|powershell)\b[^\n]*\n([\s\S]*?)^```/gm)) {
    if (/^\s*(?:npx bake|(?:pnpm|yarn|bunx?|npm) (?:exec bake|bake|create bake-app)|bake)\s/m.test(block[2])) {
      findings.push({
        severity: 'error', category, page: slug, rule: 'package-manager',
        message: 'Use an npm fence for app CLI commands so Fumadocs renders every package manager.',
      });
    }
  }

  // Warn if a guide/onboarding page uses zero Fumadocs components
  if (
    category !== 'Reference' &&
    components.size === 0 &&
    !/Diagram\b|Chart\b|Demos\b|Video\b/.test(body)
  ) {
    findings.push({
      severity: 'warn',
      category,
      page: slug,
      rule: 'fumadocs-components',
      message: 'no Fumadocs UI components used (consider Steps, Tabs, Files, Callout, Accordions, Cards, or TypeTable)',
    });
  }

  return { findings, components };
}

function main() {
  const args = process.argv.slice(2);
  let filterCategory: string | null = null;
  let strict = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--category' && args[i + 1]) {
      filterCategory = args[++i].toLowerCase();
    } else if (args[i] === '--strict') {
      strict = true;
    }
  }

  const categories = parseCategories();
  const allMdx = listAllMdxSlugs();
  const allSlugs = new Set(allMdx);
  const seen = new Map<string, string>();
  const allFindings: Finding[] = [];

  // Check Get Started has index, installation, quick-start
  const getStarted = categories.find((c) => c.name === 'Get Started');
  if (getStarted) {
    for (const req of ['index', 'installation', 'quick-start']) {
      if (!getStarted.pages.includes(req)) {
        allFindings.push({
          severity: 'error',
          category: 'Get Started',
          page: 'meta.json',
          rule: 'get-started-required',
          message: `Get Started is missing required entry "${req}"`,
        });
      }
    }
  }

  console.log('BakeNative Docs Category Audit\n');

  for (const cat of categories) {
    const catFindings: Finding[] = [];
    for (const p of cat.pages) {
      const prev = seen.get(p);
      if (prev) {
        catFindings.push({
          severity: 'error',
          category: cat.name,
          page: p,
          rule: 'duplicate-page',
          message: `${p} is listed in both "${prev}" and "${cat.name}"`,
        });
      } else {
        seen.set(p, cat.name);
      }
    }
    if (filterCategory && cat.name.toLowerCase() !== filterCategory) continue;

    if (cat.name === 'Native Modules & Views') {
      const catalog = expandFolder('modules')
        .filter(slug => allSlugs.has(slug))
        .map(slug => readFileSync(join(DOCS_DIR, slug + '.mdx'), 'utf8'))
        .join('\n').replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
      const labels = [...catalog.matchAll(/^<Availability\s+module="([^"]+)"\s*\/>/gm)].map(match => match[1]);
      const registry = JSON.parse(readFileSync(join(ROOT, 'registry/r/index.json'), 'utf8'));
      for (const name of new Set([...Object.keys(registry.modules), ...labels])) {
        if (Object.hasOwn(registry.modules, name) && labels.filter(id => id === name).length === 1) continue;
        catFindings.push({
          severity: 'error', category: cat.name, page: 'modules', rule: 'registry-availability',
          message: 'Each registry entry needs one catalog availability label. Check ' + name,
        });
      }
    }

    // Detect potential title/topic overlap inside the same category
    const tokenSets = cat.pages.map((p) => ({ page: p, tokens: titleTokens(p) }));
    for (let i = 0; i < tokenSets.length; i++) {
      for (let j = i + 1; j < tokenSets.length; j++) {
        const a = tokenSets[i];
        const b = tokenSets[j];
        if (a.tokens.size === 0 || b.tokens.size === 0) continue;
        let inter = 0;
        for (const t of a.tokens) if (b.tokens.has(t)) inter++;
        const union = a.tokens.size + b.tokens.size - inter;
        const sim = union > 0 ? inter / union : 0;
        if (inter >= 2 && sim >= 0.5) {
          catFindings.push({
            severity: 'warn',
            category: cat.name,
            page: `${a.page} <-> ${b.page}`,
            rule: 'topic-overlap',
            message: `high title overlap (${Math.round(sim * 100)}%); verify these pages are distinct or consider merging`,
          });
        }
      }
    }

    const catComponents = new Set<string>();
    let errors = 0;
    let warns = 0;

    for (const f of catFindings) {
      allFindings.push(f);
      if (f.severity === 'error') errors++;
      else warns++;
    }

    for (const page of cat.pages) {
      const { findings, components } = auditPage(cat.name, page, allSlugs);
      for (const c of components) catComponents.add(c);
      for (const f of findings) {
        catFindings.push(f);
        allFindings.push(f);
        if (f.severity === 'error') errors++;
        else warns++;
      }
    }

    const compList = catComponents.size > 0 ? [...catComponents].sort().join(', ') : 'none';
    const badge = errors > 0 ? 'FAIL' : warns > 0 ? 'WARN' : 'PASS';
    console.log(`[${badge}] ${cat.name} (${cat.pages.length} pages) — components: ${compList}`);
    for (const f of catFindings) {
      console.log(`  ${f.severity.toUpperCase()} [${f.rule}] ${f.page}: ${f.message}`);
    }
  }

  if (!filterCategory) {
    const orphans = allMdx.filter((slug) => !seen.has(slug));
    for (const orphan of orphans) {
      allFindings.push({
        severity: 'error',
        category: 'Orphans',
        page: orphan,
        rule: 'orphan-page',
        message: `${orphan}.mdx is not listed in any meta.json`,
      });
      console.log(`  ERROR [orphan-page] ${orphan}: not listed in any meta.json`);
    }
  }

  const errorCount = allFindings.filter((f) => f.severity === 'error').length;
  const warnCount = allFindings.filter((f) => f.severity === 'warn').length;
  console.log(`\nSummary: ${errorCount} error(s), ${warnCount} warning(s)`);
  if (errorCount > 0 || (strict && warnCount > 0)) process.exit(1);
}

main();
