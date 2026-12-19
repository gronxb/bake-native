#!/usr/bin/env node
// Imports upstream W3C Web Platform Tests (WPT) CSS parsing & computed-value tests
// filtered strictly to BakeNative's supported CSS properties (`bake-css-lint --supported-features`).
//
// Usage:
//   node tools/conformance/import-wpt-css.ts [--sha <commit>] [--wpt-dir <local-wpt-checkout>]
//   pnpm conformance:wpt-css:import
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSpecFixture, extractWptCssCasesFromHtml, type ExtractedWptCase } from './wpt-css-extract.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = join(REPO_ROOT, 'tests/conformance/wpt/css/upstream');
const WPT_REPO = 'https://github.com/web-platform-tests/wpt.git';
const DEFAULT_WPT_SHA = 'df1ebcf9d013325feb6d4868180aec11cb851f38';

const TARGET_SPECS = [
  'css-align',
  'css-animations',
  'css-backgrounds',
  'css-box',
  'css-color',
  'css-display',
  'css-flexbox',
  'css-fonts',
  'css-grid',
  'css-images',
  'css-logical',
  'css-masking',
  'css-overflow',
  'css-position',
  'css-sizing',
  'css-text',
  'css-text-decor',
  'css-transforms',
  'css-transitions',
  'css-ui',
  'css-values',
] as const;

function parseArgs(argv: string[]): { sha: string; wptDir: string | null } {
  let sha = DEFAULT_WPT_SHA;
  let wptDir: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--sha' && argv[i + 1]) sha = argv[++i]!;
    else if (argv[i] === '--wpt-dir' && argv[i + 1]) wptDir = resolve(argv[++i]!);
  }
  return { sha, wptDir };
}

function loadSupportedProperties(): Set<string> {
  const jsonText = execFileSync(
    'cargo',
    [
      'run',
      '--quiet',
      '--manifest-path',
      join(REPO_ROOT, 'native/rust/Cargo.toml'),
      '-p',
      'bake-css-lint',
      '--',
      '--supported-features',
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  const parsed = JSON.parse(jsonText) as { properties?: string[] };
  if (!Array.isArray(parsed.properties) || parsed.properties.length === 0) {
    throw new Error('bake-css-lint --supported-features returned no properties');
  }
  return new Set(parsed.properties.map((p) => p.toLowerCase()));
}

function sparseCheckoutWpt(sha: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'bake-wpt-css-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['remote', 'add', 'origin', WPT_REPO], { cwd: dir });
  execFileSync('git', ['config', 'core.sparseCheckout', 'true'], { cwd: dir });
  const sparsePaths = TARGET_SPECS.map((spec) => `css/${spec}/parsing/`).join('\n') + '\n';
  writeFileSync(join(dir, '.git/info/sparse-checkout'), sparsePaths, 'utf8');
  execFileSync('git', ['fetch', '--depth=1', '--filter=blob:none', 'origin', sha], { cwd: dir, stdio: 'inherit' });
  execFileSync('git', ['checkout', '-q', 'FETCH_HEAD'], { cwd: dir });
  return dir;
}

function collectParsingHtmlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectParsingHtmlFiles(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.html') &&
      (entry.name.includes('-valid') || entry.name.includes('-invalid') || entry.name.includes('-computed'))
    ) {
      files.push(full);
    }
  }
  return files.sort();
}

function main() {
  const { sha, wptDir: externalWptDir } = parseArgs(process.argv.slice(2));
  const supported = loadSupportedProperties();
  console.log(`Loaded ${supported.size} supported CSS properties from bake-css-lint.`);

  let tempDir: string | null = null;
  const wptRoot = externalWptDir ?? (tempDir = sparseCheckoutWpt(sha));

  try {
    mkdirSync(OUT_DIR, { recursive: true });
    // Clear stale generated spec files before writing fresh ones.
    for (const existing of readdirSync(OUT_DIR)) {
      if (existing.endsWith('.json')) rmSync(join(OUT_DIR, existing));
    }

    const summarySpecs: Array<{
      spec: string;
      file: string;
      total: number;
      valid: number;
      invalid: number;
      computed: number;
    }> = [];
    let grandTotal = 0;
    let grandValid = 0;
    let grandInvalid = 0;
    let grandComputed = 0;

    for (const spec of TARGET_SPECS) {
      const parsingDir = join(wptRoot, 'css', spec, 'parsing');
      const htmlFiles = collectParsingHtmlFiles(parsingDir);
      const extracted: ExtractedWptCase[] = [];
      for (const file of htmlFiles) {
        const rel = relative(wptRoot, file).replaceAll('\\', '/');
        const html = readFileSync(file, 'utf8');
        extracted.push(...extractWptCssCasesFromHtml(html, rel, supported));
      }
      if (extracted.length === 0) continue;
      const fixture = buildSpecFixture(spec, sha, extracted);
      const outFile = `${spec}.json`;
      const header = JSON.stringify(
        {
          $comment: fixture.$comment,
          license: fixture.license,
          wptSha: fixture.wptSha,
          spec: fixture.spec,
          counts: fixture.counts,
        },
        null,
        2,
      );
      const casesLines = fixture.cases.map((c) => `    ${JSON.stringify(c)}`).join(',\n');
      const compactJson = `${header.slice(0, -2)},\n  "cases": [\n${casesLines}\n  ]\n}\n`;
      writeFileSync(join(OUT_DIR, outFile), compactJson, 'utf8');
      summarySpecs.push({ spec, file: outFile, ...fixture.counts });
      grandTotal += fixture.counts.total;
      grandValid += fixture.counts.valid;
      grandInvalid += fixture.counts.invalid;
      grandComputed += fixture.counts.computed;
    }

    const manifest = {
      $comment:
        'Upstream W3C Web Platform Tests CSS parsing & computed-value fixture manifest. Regenerate with pnpm conformance:wpt-css:import.',
      license: 'BSD-3-Clause',
      sourceRepository: WPT_REPO,
      wptSha: sha,
      supportedPropertyCount: supported.size,
      totals: {
        specs: summarySpecs.length,
        total: grandTotal,
        valid: grandValid,
        invalid: grandInvalid,
        computed: grandComputed,
      },
      specs: summarySpecs,
    };
    writeFileSync(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `Imported ${grandTotal} upstream WPT CSS cases across ${summarySpecs.length} specs (valid=${grandValid}, invalid=${grandInvalid}, computed=${grandComputed}) at ${sha.slice(0, 12)}.`,
    );
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
