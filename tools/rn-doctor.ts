#!/usr/bin/env node
// RN Migration Doctor (`node tools/rn-doctor.ts <dir> [--adapter react|octane] [--json]`):
// Pure diagnostic / doctor tool (no hidden bundler aliasing). Scans a React Native project's
// sources and package.json and reports exact, philosophy-aligned BakeNative migration actions:
//   - Direct `'react-native'` imports -> `@bake-native/react` (or `@bake-native/octane`)
//   - Non-idiomatic RN components (`FlatList`, `SectionList`, `Animated`, ...) -> BakeNative equivalents
//   - Third-party RN/Expo dependencies -> BakeNative registry modules, standard web libs, or native views.
import { keyboardSourceIssues } from '../packages/compiler/src/fail-closed/keyboard.ts';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type AdapterKind = 'react' | 'octane';

export interface DoctorFinding {
  file: string;
  line: number;
  kind: 'rn-import' | 'rn-symbol' | 'rn-dependency';
  severity: 'migrate' | 'replace' | 'unsupported';
  symbol: string;
  guidance: string;
}

export interface DoctorReport {
  root: string;
  adapter: AdapterKind;
  filesScanned: number;
  findings: DoctorFinding[];
}

const SUPPORTED_RN_SYMBOLS = new Set([
  'View',
  'SafeAreaView',
  'Text',
  'Image',
  'ImageBackground',
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'ScrollView',
  'TextInput',
  'Switch',
  'ActivityIndicator',
  'Modal',
  'StyleSheet',
  'Platform',
  'Dimensions',
  'PixelRatio',
  'useWindowDimensions',
  'Alert',
  'Keyboard',
  'AppState',
  'Linking',
  'Share',
]);

const REPLACE_RN_SYMBOLS: Record<string, string> = {
  FlatList: 'Use `<List data={data} itemHeight={48} renderItem={({ item, index }) => ...} />` for fixed-height rows.',
  SectionList: 'Flatten sections and use BakeNative `<List>` from the adapter root.',
  VirtualizedList: 'Use BakeNative `<List>` from the adapter root.',
  Animated: 'Use standard CSS transitions/animations or `View` `ref` (`ViewRef.setTransform` / `setOpacity`).',
  KeyboardAvoidingView: 'Wrap the form in KeyboardAvoidingView from the renderer package.',
  StatusBar: 'Configure status bar via BakeNative page/host configuration rather than an RN StatusBar shim.',
  NativeModules: 'Declare typed BakeNative native modules (`*.native.ts`, see docs/design/native-module-specs.md).',
  requireNativeComponent: 'Declare typed BakeNative native views (`*.view.json`, see docs/design/native-views.md).',
};

const THIRD_PARTY_MAP: Record<string, { severity: 'migrate' | 'replace' | 'unsupported'; guidance: string }> = {
  'react-native': {
    severity: 'migrate',
    guidance: 'Remove `react-native` dependency once imports move to `@bake-native/react` (or `@bake-native/octane`).',
  },
  '@legendapp/list': {
    severity: 'replace',
    guidance: 'Replace with BakeNative `<List>` from `@bake-native/react`.',
  },
  '@gorhom/bottom-sheet': {
    severity: 'replace',
    guidance: 'Replace with BakeNative Top-Layer Sheet / `<dialog>`.',
  },
  'lucide-react-native': {
    severity: 'replace',
    guidance: 'Replace with `lucide-react` (standard `<svg>` lowered to `bake-svg` across all 5 platforms).',
  },
  'react-native-svg': {
    severity: 'replace',
    guidance: 'Use standard inline `<svg>` elements (rendered natively by `bake-svg` on all 5 platforms).',
  },
  'react-native-safe-area-context': {
    severity: 'replace',
    guidance: 'Use `SafeAreaView` from `@bake-native/react` or `@bake-native/octane`.',
  },
  'react-native-unistyles': {
    severity: 'replace',
    guidance: 'Replace with Tailwind v4 CSS tokens + `StyleSheet` from `@bake-native/react`.',
  },
  uniwind: {
    severity: 'replace',
    guidance: 'Remove `@import "uniwind"` and use standard Tailwind v4 (`@import "tailwindcss"`).',
  },
  'react-native-reanimated': {
    severity: 'replace',
    guidance: 'Migrate animations to CSS transitions/keyframes or `ViewRef` imperative transforms.',
  },
  'react-native-gesture-handler': {
    severity: 'replace',
    guidance: 'Migrate gestures to pointer events + CSS `touch-action`.',
  },
  'react-native-mmkv': {
    severity: 'replace',
    guidance:
      'Run `bake add kv-storage` (registry/modules/kv-storage): `getString` / `set` / `delete` / `contains` / `getAllKeys` / `clearAll`, synchronous; `new MMKV({ id })` becomes `createKvStorage({ id })`. Numbers, booleans and buffers are stored as strings.',
  },
  'react-native-webview': {
    severity: 'replace',
    guidance: 'Use BakeNative Embedded WebView native view (WKWebView / Android WebView / WebView2 / iframe).',
  },
  'expo-clipboard': { severity: 'replace', guidance: 'Run `bake add clipboard` (registry/modules/clipboard).' },
  'expo-haptics': { severity: 'replace', guidance: 'Run `bake add haptics` (registry/modules/haptics).' },
  'expo-linking': { severity: 'replace', guidance: 'Run `bake add linking` (registry/modules/linking).' },
  'expo-secure-store': {
    severity: 'replace',
    guidance: 'Run `bake add secure-storage` (registry/modules/secure-storage).',
  },
  'expo-store-review': {
    severity: 'replace',
    guidance: 'Run `bake add store-review` (registry/modules/store-review).',
  },
  'expo-constants': { severity: 'replace', guidance: 'Run `bake add app-info` (registry/modules/app-info).' },
  'expo-font': { severity: 'replace', guidance: 'Configure `fonts: [...]` in `bake.config.ts`.' },
  'expo-image': { severity: 'replace', guidance: 'Use `Image` from `@bake-native/react` or standard `<img>`.' },
  'expo-router': { severity: 'replace', guidance: 'Migrate routing to `@bake-native/screens` / app router.' },
  'react-native-screens': { severity: 'replace', guidance: 'Use `@bake-native/screens`.' },
};

const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.tsrx']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.bake', '.git', '.out', '.cache', 'build', 'target']);

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(full, out);
    else if (SOURCE_EXTS.has(extname(entry.name))) out.push(full);
  }
  return out;
}

function lineNumberAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

export function scanProject(rootDir: string, adapter: AdapterKind = 'react'): DoctorReport {
  const root = resolve(rootDir);
  const pkgName = adapter === 'octane' ? '@bake-native/octane' : '@bake-native/react';
  const findings: DoctorFinding[] = [];

  const pkgPath = join(root, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      for (const dep of Object.keys(allDeps).sort()) {
        const mapped = THIRD_PARTY_MAP[dep];
        if (mapped) {
          findings.push({
            file: 'package.json',
            line: 1,
            kind: 'rn-dependency',
            severity: mapped.severity,
            symbol: dep,
            guidance: mapped.guidance,
          });
        }
      }
    } catch {}
  }

  const files = statSync(root).isFile() ? [root] : walkSourceFiles(root);
  const importRe = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;

  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const rel = relative(root, file).replaceAll('\\', '/') || file;
    if (/setAvoidanceMode|KeyboardAvoidanceMode/.test(src)) {
      for (const i of keyboardSourceIssues(file, src)) {
        findings.push({
          file: rel,
          line: lineNumberAt(src, i.start),
          kind: 'rn-symbol',
          severity: 'replace',
          symbol: i.subject,
          guidance: i.message,
        });
      }
    }
    let m: RegExpExecArray | null;
    importRe.lastIndex = 0;
    while ((m = importRe.exec(src))) {
      const clause = m[1].trim();
      const spec = m[2];
      const line = lineNumberAt(src, m.index);

      if (spec === 'react-native' || spec.startsWith('react-native/')) {
        const named = clause.match(/\{([\s\S]*?)\}/)?.[1];
        if (!named) {
          findings.push({
            file: rel,
            line,
            kind: 'rn-import',
            severity: 'migrate',
            symbol: spec,
            guidance: `Replace \`from '${spec}'\` with explicit named imports from \`${pkgName}\`.`,
          });
          continue;
        }
        const names = named
          .split(',')
          .map((s) =>
            s
              .trim()
              .replace(/^type\s+/, '')
              .split(/\s+as\s+/)[0]
              .trim(),
          )
          .filter(Boolean);
        for (const name of names) {
          if (SUPPORTED_RN_SYMBOLS.has(name)) {
            findings.push({
              file: rel,
              line,
              kind: 'rn-symbol',
              severity: 'migrate',
              symbol: name,
              guidance: `Import \`${name}\` from \`${pkgName}\`.`,
            });
          } else if (REPLACE_RN_SYMBOLS[name]) {
            findings.push({
              file: rel,
              line,
              kind: 'rn-symbol',
              severity: 'replace',
              symbol: name,
              guidance: REPLACE_RN_SYMBOLS[name],
            });
          } else {
            findings.push({
              file: rel,
              line,
              kind: 'rn-symbol',
              severity: 'unsupported',
              symbol: name,
              guidance: `\`${name}\` is outside BakeNative's philosophy-aligned RN subset; refactor to standard Web/CSS or a BakeNative native module/view.`,
            });
          }
        }
      } else if (THIRD_PARTY_MAP[spec]) {
        const mapped = THIRD_PARTY_MAP[spec];
        findings.push({
          file: rel,
          line,
          kind: 'rn-dependency',
          severity: mapped.severity,
          symbol: spec,
          guidance: mapped.guidance,
        });
      }
    }
  }

  return { root, adapter, filesScanned: files.length, findings };
}

export function formatReport(report: DoctorReport): string {
  if (report.findings.length === 0) {
    return `rn-doctor: ${report.filesScanned} file(s) scanned in ${report.root} — 0 RN migration items remaining.`;
  }
  const counts = { migrate: 0, replace: 0, unsupported: 0 };
  for (const f of report.findings) counts[f.severity]++;
  const lines = [
    `rn-doctor (${report.adapter}): ${report.filesScanned} file(s) scanned — ${report.findings.length} finding(s) (${counts.migrate} migrate, ${counts.replace} replace, ${counts.unsupported} unsupported)`,
  ];
  for (const f of report.findings) {
    lines.push(`  [${f.severity}] ${f.file}:${f.line} ${f.symbol} -> ${f.guidance}`);
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const adapterIdx = argv.indexOf('--adapter');
  const adapter = (adapterIdx >= 0 ? argv[adapterIdx + 1] : 'react') as AdapterKind;
  const target = argv.find((a, i) => !a.startsWith('--') && (adapterIdx < 0 || i !== adapterIdx + 1)) ?? process.cwd();
  const report = scanProject(target, adapter);
  console.log(asJson ? JSON.stringify(report, null, 2) : formatReport(report));
}
