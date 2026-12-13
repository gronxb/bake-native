import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';

// CLI-only JavaScript dependencies are bundled (tools/check-deps.ts keeps them out of dependencies): Optique, Clack, and
// unconfig with what it imports for bake.config.ts. The library entry (src/index.ts) imports none
// of them; config.test.ts walks its chunk graph to keep it so.
const BUNDLED = [
  '@optique/core',
  '@optique/run',
  '@clack/prompts',
  '@clack/core',
  'fast-string-width',
  'fast-string-truncated-width',
  'fast-wrap-ansi',
  'sisteransi',
  'unconfig',
  'unconfig-core',
  'quansync',
  '@quansync/fs',
  'defu',
  'magic-string',
  '@jridgewell/sourcemap-codec',
];

// Ship the hashes of the lockfile's web polyfills. Installing the CLI should
// not install hundreds of megabytes of locale data and source maps.
function webIntlCatalog(here: string) {
  const catalog: Record<string, { version: string; files: Record<string, string> }> = {};
  function add(name: string, from: string) {
    const entry = createRequire(from).resolve(name);
    const dir = dirname(entry);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (catalog[name]?.version === pkg.version) return;
    if (catalog[name] || !name.startsWith('@formatjs/') || pkg.name !== name)
      throw new Error(`Unexpected FormatJS dependency ${name}@${pkg.version}`);
    const paths = ['package.json', 'LICENSE.md', 'index.js', 'polyfill-force.js', 'add-all-tz.js'];
    if (existsSync(join(dir, 'locale-data')))
      for (const file of readdirSync(join(dir, 'locale-data')).sort())
        if (file.endsWith('.js')) paths.push('locale-data/' + file);
    const files: Record<string, string> = {};
    for (const path of paths) {
      const file = join(dir, path);
      if (existsSync(file)) files[path] = createHash('sha256').update(readFileSync(file)).digest('base64');
    }
    catalog[name] = { version: pkg.version, files };
    for (const dep of Object.keys(pkg.dependencies ?? {})) add(dep, entry);
  }
  const file = join(here, 'package.json');
  for (const name of Object.keys(JSON.parse(readFileSync(file, 'utf8')).devDependencies))
    if (name.startsWith('@formatjs/')) add(name, file);
  return catalog;
}

// The npm packages the built chunks contain, as built: dist/third-party.json (not published).
// tools/release/third-party.ts writes their licenses into THIRD_PARTY_NOTICES.txt.
function bundledPackages() {
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    name: 'bake-bundled-packages',
    generateBundle(_options: unknown, bundle: Record<string, { type: string; moduleIds?: string[] }>) {
      const found = new Map<string, { name: string; version: string; license: string | null; dir: string }>();
      for (const chunk of Object.values(bundle)) {
        for (const raw of chunk.type === 'chunk' ? (chunk.moduleIds ?? []) : []) {
          // Module ids are native paths (backslashes on Windows): compare with forward slashes.
          const id = raw.replaceAll('\\', '/');
          const at = id.lastIndexOf('/node_modules/');
          if (raw.startsWith('\0') || at < 0) continue;
          const parts = id.slice(at + 14).split('/');
          const dir = id.slice(0, at + 14) + parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/');
          if (found.has(dir) || !existsSync(join(dir, 'package.json'))) continue;
          const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
          found.set(dir, {
            name: pkg.name,
            version: pkg.version,
            license: pkg.license ?? null,
            dir: relative(here, dir).replaceAll('\\', '/'),
          });
        }
      }
      const packages = [...found.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
      );
      mkdirSync(join(here, 'dist'), { recursive: true });
      writeFileSync(join(here, 'dist/formatjs-web.json'), JSON.stringify(webIntlCatalog(here)));
      writeFileSync(join(here, 'dist/third-party.json'), JSON.stringify({ packages }, null, 2) + '\n');
    },
  };
}

export default defineConfig({
  entry: {
    config: 'src/config.ts',
    compiler: 'src/compiler.ts',
    internal: 'src/internal.ts',
    bake: 'cli/bin.ts',
    'mobile-worker': 'src/mobile-worker.ts',
    fingerprint: 'src/fingerprint.ts',
  },
  platform: 'node',
  format: 'esm',
  fixedExtension: false,
  target: 'node22',
  alias: { jiti: fileURLToPath(new URL('./cli/jiti-stub.ts', import.meta.url)) },
  deps: { onlyBundle: BUNDLED },
  plugins: [bundledPackages()],
  dts: { entry: ['src/config.ts', 'src/fingerprint.ts'] },
});
