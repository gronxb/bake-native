import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';

// CLI-only dependencies are bundled into dist/ so `pnpm create bake-app` installs zero runtime
// packages (no toolchain or Hermes downloads during scaffolding).
const BUNDLED = [
  '@optique/core',
  '@optique/run',
  '@clack/prompts',
  '@clack/core',
  'fast-string-width',
  'fast-string-truncated-width',
  'fast-wrap-ansi',
  'sisteransi',
];

function bundledPackages() {
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    name: 'bake-bundled-packages',
    generateBundle(_options: unknown, bundle: Record<string, { type: string; moduleIds?: string[] }>) {
      const found = new Map<string, { name: string; version: string; license: string | null; dir: string }>();
      for (const chunk of Object.values(bundle)) {
        for (const raw of chunk.type === 'chunk' ? (chunk.moduleIds ?? []) : []) {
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
      writeFileSync(join(here, 'dist/third-party.json'), JSON.stringify({ packages }, null, 2) + '\n');
    },
  };
}

/** Parse named catalogs from pnpm-workspace.yaml so generated app metadata never contains `catalog:` ranges. */
function readWorkspaceCatalogs(repoRoot: string): Record<string, Record<string, string>> {
  const yaml = readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
  const block = yaml.split(/^catalogs:\s*$/m)[1] ?? '';
  const catalogs: Record<string, Record<string, string>> = {};
  let current: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    if (/^\S/.test(line)) break;
    const cat = /^ {2}([a-zA-Z0-9_-]+):\s*$/.exec(line);
    if (cat) {
      current = cat[1];
      catalogs[current] = {};
      continue;
    }
    if (!current) continue;
    const entry = /^ {4}['"]?([^'":#\s]+)['"]?:\s*['"]?([^'"#\s]+)['"]?/.exec(line);
    if (entry) catalogs[current][entry[1]] = entry[2];
  }
  return catalogs;
}

function resolveCatalog(
  name: string,
  range: string | undefined,
  catalogs: Record<string, Record<string, string>>,
): string {
  if (!range) return '';
  if (range.startsWith('catalog:')) {
    const group = range.slice('catalog:'.length);
    const resolved = catalogs[group]?.[name];
    if (!resolved) throw new Error(`create-bake-app build: cannot resolve ${name}@${range} from pnpm-workspace.yaml`);
    return resolved;
  }
  return range;
}

/** Write dist/meta.json and dist/screens/package.json without workspace: or catalog: ranges. */
function writeMetadata() {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = join(here, '../..');
  const catalogs = readWorkspaceCatalogs(repoRoot);
  const readJson = (rel: string) => JSON.parse(readFileSync(join(repoRoot, rel), 'utf8'));
  const corePkg = readJson('packages/core/package.json');
  const compilerPkg = readJson('packages/compiler/package.json');
  const cliPkg = readJson('packages/cli/package.json');
  const reactPkg = readJson('packages/react/package.json');
  const octanePkg = readJson('packages/octane/package.json');
  const screensPkg = readJson('packages/screens/package.json');
  const compat = readJson('packages/core/compat.json');
  const shadcnExample = readJson('examples/react-shadcn-base/package.json');

  const meta = {
    core: {
      name: String(corePkg.name),
      version: String(corePkg.version),
    },
    cli: {
      name: String(cliPkg.name),
      version: String(cliPkg.version),
    },
    react: {
      name: String(reactPkg.name),
      version: String(reactPkg.version),
      react: String(reactPkg.peerDependencies.react),
      reactDom: String(reactPkg.peerDependencies['react-dom']),
      reactTypes: resolveCatalog('@types/react', reactPkg.devDependencies['@types/react'], catalogs),
    },
    octane: {
      name: String(octanePkg.name),
      version: String(octanePkg.version),
      octane: String(compat.octane),
      oxc: String(compilerPkg.dependencies['@tsrx/oxc']),
    },
    tools: {
      typescript: resolveCatalog('typescript', cliPkg.devDependencies.typescript, catalogs),
    },
    shadcn: {
      tailwindcss: String(shadcnExample.dependencies.tailwindcss),
      tailwindPostcss: String(shadcnExample.devDependencies['@tailwindcss/postcss']),
      postcss: String(shadcnExample.devDependencies.postcss),
      baseUi: String(shadcnExample.dependencies['@base-ui/react']),
      lucide: String(shadcnExample.dependencies['lucide-react']),
      cva: String(shadcnExample.dependencies['class-variance-authority']),
      clsx: '^2.1.1',
      tailwindMerge: '^3.3.0',
    },
  };

  mkdirSync(join(here, 'dist/screens'), { recursive: true });
  writeFileSync(join(here, 'dist/meta.json'), JSON.stringify(meta, null, 2) + '\n');
  writeFileSync(
    join(here, 'dist/screens/package.json'),
    JSON.stringify({ name: screensPkg.name, version: screensPkg.version }, null, 2) + '\n',
  );
}

export default defineConfig({
  entry: {
    bin: 'src/bin.ts',
    index: 'src/index.ts',
  },
  platform: 'node',
  format: 'esm',
  fixedExtension: false,
  target: 'node22',
  deps: { onlyBundle: BUNDLED },
  plugins: [bundledPackages()],
  copy: [
    { from: '../../docs/logo/ios/AppIcon.appiconset/AppIcon-1024.png', to: 'dist/icons' },
    { from: '../../docs/logo/macos/AppIcon.icns', to: 'dist/icons' },
    { from: '../../docs/logo/web/favicon.ico', to: 'dist/icons' },
    { from: '../screens/src/BakeNativeScreen.native.ts', to: 'dist/screens' },
    { from: '../../native/android/gradle/libs.versions.toml', to: 'dist/android/gradle' },
    { from: '../../native/android/gradlew.bat', to: 'dist/android' },
  ],
  dts: { entry: ['src/index.ts'] },
  onSuccess: writeMetadata,
});
