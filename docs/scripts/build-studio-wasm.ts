// Builds the Rust `bake-core` WebAssembly preview engine (`bake-wasm`) for Bake Studio
// and generates deterministic sample `.baked` snapshots under `docs/public/studio/`.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(docsDir, '..');

// Dynamic runtime import keeps untyped JS files under packages/core/src/signal out of docs's strict TS graph.
const bakedFormatUrl = pathToFileURL(join(repoDir, 'packages', 'core', 'src', 'signal', 'baked-format.js')).href;
const styleKeysUrl = pathToFileURL(join(repoDir, 'packages', 'core', 'src', 'signal', 'style-keys.js')).href;
const { BAKED_MAGIC, encodeBaked } = (await import(bakedFormatUrl)) as {
  BAKED_MAGIC: number;
  encodeBaked: (
    rootNode: unknown,
    options?: { cssSource?: string; flags?: number; hbcIdentity?: bigint; refWidth?: number; refHeight?: number },
  ) => Uint8Array;
};
const { KIND_TABLE_VERSION, STYLE_KEY_NAMES, STYLE_SCHEMA_VERSION, TAG_NAMES } = (await import(styleKeysUrl)) as {
  KIND_TABLE_VERSION: number;
  STYLE_KEY_NAMES: string[];
  STYLE_SCHEMA_VERSION: number;
  TAG_NAMES: string[];
};
const rustDir = join(repoDir, 'native', 'rust');
const outDir = join(docsDir, 'public', 'studio');
const wasmOut = join(outDir, 'bake-core.wasm');
const samplesDir = join(outDir, 'samples');
const stampFile = join(repoDir, '.bake-check', 'studio-wasm.stamp');

mkdirSync(samplesDir, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Build `bake-wasm` -> `docs/public/studio/bake-core.wasm`
// ---------------------------------------------------------------------------

function computeRustStamp(): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['target', 'tests', 'benches', 'examples'].includes(entry.name)) walk(full);
      } else if (/\.(rs|toml)$/.test(entry.name)) {
        hash.update(full.slice(repoDir.length)).update(readFileSync(full));
      }
    }
  };
  for (const crate of ['bake-wasm', 'bake-core', 'bake-css']) {
    walk(join(rustDir, 'crates', crate));
  }
  const lockfile = join(rustDir, 'Cargo.lock');
  if (existsSync(lockfile)) hash.update(readFileSync(lockfile));
  return hash.digest('hex');
}

function loadMsvcEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  if (process.platform !== 'win32') return env;
  if (spawnSync('where', ['link.exe'], { stdio: 'ignore' }).status === 0) return env;
  const setupBat = process.env.BAKE_MSVC_SETUP_BAT;
  if (!setupBat || !existsSync(setupBat)) return env;
  const res = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${setupBat}" >nul && set`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status === 0 && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/)) {
      const eq = line.indexOf('=');
      if (eq > 0) env[line.slice(0, eq)] = line.slice(eq + 1);
    }
  }
  return env;
}

function buildWasm() {
  const digest = computeRustStamp();
  if (existsSync(wasmOut) && existsSync(stampFile) && readFileSync(stampFile, 'utf8').trim() === digest) {
    console.log(`studio wasm: up to date (${wasmOut})`);
    return;
  }

  const cargoCheck = spawnSync('cargo', ['--version'], { stdio: 'ignore' });
  const targetCheck = spawnSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' });
  const hasWasmTarget =
    cargoCheck.status === 0 && targetCheck.status === 0 && targetCheck.stdout.includes('wasm32-unknown-unknown');

  if (!hasWasmTarget) {
    if (existsSync(wasmOut)) {
      console.log('studio wasm: rustup wasm32-unknown-unknown unavailable, keeping existing bake-core.wasm');
      return;
    }
    throw new Error(
      'bake-core.wasm is missing and wasm32-unknown-unknown target is not installed. Run `rustup target add wasm32-unknown-unknown`.',
    );
  }

  const env = loadMsvcEnv();
  execFileSync(
    'cargo',
    [
      'rustc',
      '--manifest-path',
      join(rustDir, 'Cargo.toml'),
      '--target',
      'wasm32-unknown-unknown',
      '--release',
      '-p',
      'bake-wasm',
      '--lib',
      '--crate-type',
      'cdylib',
    ],
    { cwd: repoDir, env, stdio: 'inherit' },
  );

  // CARGO_TARGET_DIR (pnpm check gives it a directory no long cargo run holds) or the workspace's.
  const targetDir = process.env.CARGO_TARGET_DIR
    ? resolve(repoDir, process.env.CARGO_TARGET_DIR)
    : join(rustDir, 'target');
  const built = join(targetDir, 'wasm32-unknown-unknown', 'release', 'bake_wasm.wasm');
  if (!existsSync(built)) {
    throw new Error(`Expected built wasm at ${built}`);
  }
  copyFileSync(built, wasmOut);
  mkdirSync(dirname(stampFile), { recursive: true });
  writeFileSync(stampFile, `${digest}\n`);
  console.log(`studio wasm: built -> ${wasmOut}`);
}

// ---------------------------------------------------------------------------
// 2. Generate deterministic built-in sample `.baked` files
// ---------------------------------------------------------------------------

const TAG = Object.fromEntries(TAG_NAMES.map((name, idx) => [name, idx])) as Record<string, number>;
const KEY_MAP = Object.fromEntries(STYLE_KEY_NAMES.map((name, idx) => [name, idx])) as Record<string, number>;
const keyId = (name: string): number => {
  const id = KEY_MAP[name];
  if (id === undefined) throw new Error(`Unknown BakeNative style key: ${name}`);
  return id;
};

interface NodeSpec {
  tag: string;
  className?: string;
  text?: string;
  customPayload?: string;
  imageSrc?: string;
  floats?: number[];
  handlers?: number;
  styles?: Array<[number, number, number?]>;
  children?: NodeSpec[];
}

function toMockNode(spec: NodeSpec): any {
  return {
    kind: TAG[spec.tag] ?? 0,
    className: spec.className ?? '',
    text: spec.text ?? '',
    customPayload: spec.customPayload ?? '',
    imageSrc: spec.imageSrc ?? '',
    floats: spec.floats ?? [],
    handlers: spec.handlers ?? 0,
    styles: spec.styles ?? [],
    children: (spec.children ?? []).map(toMockNode),
  };
}

const PARAM_START = '\u001Ebn:param:';
const PARAM_SEP = '\u001F';
const PARAM_END = '\u001E';
const bakedToken = (key: string, fallback: string) => `${PARAM_START}${key}${PARAM_SEP}${fallback}${PARAM_END}`;

function buildProductDetailSample(): Uint8Array {
  const css = `
:root {
  --bg: #faf8f5;
  --card: #ffffff;
  --surface: #f2ede6;
  --ink: #1c1917;
  --muted: #675e56;
  --border: rgba(28, 25, 23, 0.1);
  --accent: #b4421c;
  --accent-soft: rgba(180, 66, 28, 0.12);
  --promo-bg: rgba(21, 128, 61, 0.12);
  --promo-fg: #15803d;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #121110;
    --card: #1b1917;
    --surface: #25221f;
    --ink: #f5f2ee;
    --muted: #a69d95;
    --border: rgba(255, 255, 255, 0.1);
    --accent: #ff8956;
    --accent-soft: rgba(255, 137, 86, 0.16);
    --promo-bg: rgba(74, 222, 128, 0.16);
    --promo-fg: #4ade80;
  }
}
body { margin: 0; background-color: var(--bg); color: var(--ink); }
* { box-sizing: border-box; }
p { margin: 0; }
.screen { display: flex; flex-direction: column; height: 100vh; background-color: var(--bg); }
.content { display: flex; flex-direction: column; gap: 16px; padding: 14px 18px 36px 18px; }
.hero-card {
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  overflow: hidden;
  background-color: var(--card);
  border: 1px solid var(--border);
}
.hero-photo { width: 100%; height: 240px; object-fit: cover; }
.hero-body { display: flex; flex-direction: column; gap: 8px; padding: 16px; }
.eyebrow-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 8px; }
.sku { font-size: 11px; font-weight: 700; letter-spacing: 0.7px; color: var(--muted); text-transform: uppercase; }
.promo-pill {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background-color: var(--promo-bg);
  color: var(--promo-fg);
}
.title { font-size: 22px; font-weight: 700; color: var(--ink); line-height: 28px; }
.price-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; }
.price { font-size: 20px; font-weight: 700; color: var(--ink); }
.rating { font-size: 12px; font-weight: 600; color: var(--muted); }
.section-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 15px 16px;
  border-radius: 14px;
  background-color: var(--card);
  border: 1px solid var(--border);
}
.section-label { font-size: 11px; font-weight: 700; letter-spacing: 0.7px; color: var(--muted); text-transform: uppercase; }
.kv-grid { display: flex; flex-direction: row; gap: 10px; }
.kv-box {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 10px;
  background-color: var(--surface);
}
.kv-k { font-size: 11px; color: var(--muted); }
.kv-v { font-size: 14px; font-weight: 700; color: var(--ink); }
.promo-banner {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-radius: 12px;
  background-color: var(--accent-soft);
}
.promo-title { font-size: 13px; font-weight: 700; color: var(--accent); }
.promo-note { font-size: 12px; color: var(--muted); }
.cta {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  height: 48px;
  border-radius: 12px;
  background-color: var(--accent);
}
.cta-label { font-size: 15px; font-weight: 700; color: #ffffff; }
.spec-row {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}
.spec-k { font-size: 13px; color: var(--muted); }
.spec-v { font-size: 13px; font-weight: 600; color: var(--ink); }
.desc { font-size: 13px; line-height: 20px; color: var(--muted); }
`.trim();

  const idTok = bakedToken('params.id', 'NRW-402');
  const colorTok = bakedToken('search.color', 'Forest');
  const sizeTok = bakedToken('search.size', 'Medium');
  const promoTok = bakedToken('search.promo', 'WINTER20');

  const specs: Array<[string, string]> = [
    ['Product ID (:id)', idTok],
    ['Color (?color)', colorTok],
    ['Size (?size)', sizeTok],
    ['Promo (?promo)', promoTok],
    ['Material', '18 oz waxed organic cotton canvas'],
    ['Capacity', '24 L · fits 16-inch laptop'],
    ['Shipping', 'Free express delivery in 2 days'],
    ['Warranty', 'Lifetime seam & hardware repair'],
  ];

  const root = {
    children: [
      toMockNode({
        tag: 'div',
        className: 'screen',
        children: [
          {
            tag: 'NativeHeader',
            handlers: 1,
            customPayload: JSON.stringify({
              title: 'Product Detail',
              subtitle: `Item #${idTok}`,
              largeTitle: false,
            }),
          },
          {
            tag: 'ScrollView',
            handlers: 2,
            styles: [[keyId('flex'), 1, 0]],
            children: [
              {
                tag: 'div',
                className: 'content',
                children: [
                  {
                    tag: 'div',
                    className: 'hero-card',
                    children: [
                      {
                        tag: 'img',
                        className: 'hero-photo',
                        imageSrc: 'asset://backpack.bc323a36.jpg',
                      },
                      {
                        tag: 'div',
                        className: 'hero-body',
                        children: [
                          {
                            tag: 'div',
                            className: 'eyebrow-row',
                            children: [
                              { tag: 'span', className: 'sku', text: `SKU #${idTok} · NORROW STUDIO` },
                              { tag: 'span', className: 'promo-pill', text: `CODE ${promoTok}` },
                            ],
                          },
                          { tag: 'p', className: 'title', text: `Alpine Canvas Pack — ${colorTok}` },
                          {
                            tag: 'div',
                            className: 'price-row',
                            children: [
                              { tag: 'span', className: 'price', text: '$168.00' },
                              { tag: 'span', className: 'rating', text: '★ 4.9 (214 reviews)' },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    tag: 'div',
                    className: 'section-card',
                    children: [
                      { tag: 'span', className: 'section-label', text: 'SELECTED CONFIGURATION (FRAME-0 PARAMS)' },
                      {
                        tag: 'div',
                        className: 'kv-grid',
                        children: [
                          {
                            tag: 'div',
                            className: 'kv-box',
                            children: [
                              { tag: 'span', className: 'kv-k', text: 'Color (?color)' },
                              { tag: 'span', className: 'kv-v', text: colorTok },
                            ],
                          },
                          {
                            tag: 'div',
                            className: 'kv-box',
                            children: [
                              { tag: 'span', className: 'kv-k', text: 'Size (?size)' },
                              { tag: 'span', className: 'kv-v', text: sizeTok },
                            ],
                          },
                        ],
                      },
                      {
                        tag: 'div',
                        className: 'promo-banner',
                        children: [
                          { tag: 'span', className: 'promo-title', text: `Promo ${promoTok} applied` },
                          { tag: 'span', className: 'promo-note', text: '20% off at checkout' },
                        ],
                      },
                      {
                        tag: 'Pressable',
                        className: 'cta',
                        handlers: 1,
                        children: [
                          {
                            tag: 'Text',
                            className: 'cta-label',
                            text: `Add to Bag · ${sizeTok} (${colorTok})`,
                          },
                        ],
                      },
                    ],
                  },
                  {
                    tag: 'div',
                    className: 'section-card',
                    children: [
                      { tag: 'span', className: 'section-label', text: 'DETAILS & SPECIFICATIONS' },
                      {
                        tag: 'p',
                        className: 'desc',
                        text: 'Weather-sealed daily pack built for commute and trail. Route and query parameters substitute directly into the native frame before JavaScript boots.',
                      },
                      ...specs.map(([k, v]) => ({
                        tag: 'div',
                        className: 'spec-row',
                        children: [
                          { tag: 'span', className: 'spec-k', text: k },
                          { tag: 'span', className: 'spec-v', text: v },
                        ],
                      })),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ],
  };

  return encodeBaked(root, { cssSource: css, hbcIdentity: 0x50524f4444455441n, refWidth: 393, refHeight: 852 });
}

function buildSwiftUiSample(): Uint8Array {
  const hostTree = {
    id: 1,
    kind: 'host',
    props: { matchContents: false },
    text: '',
    children: [
      {
        id: 2,
        kind: 'navigationstack',
        props: {},
        text: '',
        children: [
          {
            id: 3,
            kind: 'form',
            props: {
              modifiers: [{ $type: 'navigationTitle', title: 'BakeNative' }],
            },
            text: '',
            children: [
              {
                id: 4,
                kind: 'section',
                props: {},
                text: '',
                children: [
                  {
                    id: 5,
                    kind: 'contentunavailableview',
                    props: {
                      title: 'Native SwiftUI',
                      systemImage: 'sparkles',
                      description:
                        'Rendered directly by UIKit and SwiftUI from a compiled .baked first-screen snapshot.',
                    },
                    text: '',
                    children: [],
                  },
                  {
                    id: 6,
                    kind: 'button',
                    props: { label: 'Open Sheet', systemImage: 'square.and.arrow.up' },
                    text: '',
                    children: [],
                  },
                ],
              },
              {
                id: 7,
                kind: 'section',
                props: {
                  title: 'Controls',
                  footer: 'Every control maps to a native SwiftUI view on iOS and macOS.',
                },
                text: '',
                children: [
                  {
                    id: 8,
                    kind: 'toggle',
                    props: { label: 'Wi-Fi', isOn: true },
                    text: '',
                    children: [],
                  },
                  {
                    id: 9,
                    kind: 'picker',
                    props: { label: 'Theme', selection: 'system' },
                    text: '',
                    children: [
                      {
                        id: 10,
                        kind: 'text',
                        props: { modifiers: [{ $type: 'tag', value: 'light' }] },
                        text: 'Light',
                        children: [],
                      },
                      {
                        id: 11,
                        kind: 'text',
                        props: { modifiers: [{ $type: 'tag', value: 'dark' }] },
                        text: 'Dark',
                        children: [],
                      },
                      {
                        id: 12,
                        kind: 'text',
                        props: { modifiers: [{ $type: 'tag', value: 'system' }] },
                        text: 'System',
                        children: [],
                      },
                    ],
                  },
                  {
                    id: 13,
                    kind: 'textfield',
                    props: { placeholder: 'Your name', text: '' },
                    text: '',
                    children: [],
                  },
                ],
              },
              {
                id: 14,
                kind: 'section',
                props: { title: 'Resources' },
                text: '',
                children: [
                  {
                    id: 15,
                    kind: 'link',
                    props: {
                      label: 'SwiftUI Guide',
                      systemImage: 'globe',
                      destination: 'https://bake-native.com/docs/guides/swift-ui',
                    },
                    text: '',
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const preferencesSheet = {
    id: 20,
    kind: 'host',
    props: { matchContents: false },
    text: '',
    children: [
      {
        id: 21,
        kind: 'bottomsheet',
        props: { isPresented: false, fitToContents: false },
        text: '',
        children: [
          {
            id: 22,
            kind: 'navigationstack',
            props: {},
            text: '',
            children: [
              {
                id: 23,
                kind: 'form',
                props: { modifiers: [{ $type: 'navigationTitle', title: 'Preferences' }] },
                text: '',
                children: [
                  {
                    id: 24,
                    kind: 'section',
                    props: { title: 'Appearance' },
                    text: '',
                    children: [
                      {
                        id: 25,
                        kind: 'toggle',
                        props: { label: 'Reduce Motion', isOn: false },
                        text: '',
                        children: [],
                      },
                      {
                        id: 26,
                        kind: 'toggle',
                        props: { label: 'Live Reload', isOn: true },
                        text: '',
                        children: [],
                      },
                      {
                        id: 27,
                        kind: 'picker',
                        props: { label: 'Renderer', selection: 'octane' },
                        text: '',
                        children: [
                          {
                            id: 28,
                            kind: 'text',
                            props: { modifiers: [{ $type: 'tag', value: 'octane' }] },
                            text: 'Octane',
                            children: [],
                          },
                          {
                            id: 29,
                            kind: 'text',
                            props: { modifiers: [{ $type: 'tag', value: 'react' }] },
                            text: 'React',
                            children: [],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    id: 30,
                    kind: 'section',
                    props: { title: 'Diagnostics' },
                    text: '',
                    children: [
                      {
                        id: 31,
                        kind: 'label',
                        props: { title: 'Zero-JS First Frame', systemImage: 'bolt.fill' },
                        text: '',
                        children: [],
                      },
                      {
                        id: 32,
                        kind: 'label',
                        props: { title: 'Strict Schema v2', systemImage: 'shield.fill' },
                        text: '',
                        children: [],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const root = {
    children: [
      toMockNode({
        tag: 'SwiftUi',
        customPayload: JSON.stringify(hostTree),
        styles: [
          [keyId('width'), 100, 1],
          [keyId('height'), 100, 1],
        ],
      }),
      toMockNode({
        tag: 'SwiftUi',
        customPayload: JSON.stringify(preferencesSheet),
        styles: [
          [keyId('width'), 0, 0],
          [keyId('height'), 0, 0],
        ],
      }),
    ],
  };

  return encodeBaked(root, { cssSource: '', hbcIdentity: 0x5357494654554931n, refWidth: 393, refHeight: 852 });
}

interface ParsedBakedHeader {
  version: number;
  nodeCount: number;
  styleSchema: number;
  kindTable: number;
  maxKind: number;
}

function parseBakedHeader(buf: Buffer): ParsedBakedHeader | null {
  if (buf.byteLength < 80) return null;
  if (buf.readUInt32LE(0) !== BAKED_MAGIC) return null;
  const version = buf.readUInt16LE(4);
  const nodeCount = buf.readUInt32LE(8);
  const styleSchema = buf.readUInt16LE(12);
  const kindTable = buf.readUInt16LE(14);
  const nodesOffset = buf.readUInt32LE(32);
  if (nodesOffset < 80 || nodesOffset + nodeCount * 48 > buf.byteLength) return null;
  let maxKind = -1;
  for (let i = 0; i < nodeCount; i++) {
    const k = buf[nodesOffset + i * 48]!;
    if (k > maxKind) maxKind = k;
  }
  return { version, nodeCount, styleSchema, kindTable, maxKind };
}

function isStrictCurrentBaked(buf: Buffer): boolean {
  const h = parseBakedHeader(buf);
  return h !== null && h.version === 2 && h.styleSchema === STYLE_SCHEMA_VERSION && h.kindTable === KIND_TABLE_VERSION;
}

/** Upgrade an append-only v2 kind-table buffer to v3 when every node kind is < 70 (Tag::Legend = 70). */
function normalizeCurrentBaked(buf: Buffer): Buffer | null {
  const h = parseBakedHeader(buf);
  if (!h || h.version !== 2 || h.styleSchema !== STYLE_SCHEMA_VERSION) return null;
  if (h.kindTable === KIND_TABLE_VERSION) return buf;
  if (h.kindTable === 2 && KIND_TABLE_VERSION === 3 && h.maxKind < 70) {
    const out = Buffer.from(buf);
    out.writeUInt16LE(KIND_TABLE_VERSION, 14);
    return out;
  }
  return null;
}

function copyRealNorrowSample(): { bytes: number } {
  const norrowOutDir = join(samplesDir, 'norrow');
  const norrowAssetsOut = join(norrowOutDir, 'assets');
  const bakedOut = join(norrowOutDir, 'frame.baked');
  mkdirSync(norrowAssetsOut, { recursive: true });

  const candidates = [
    join(repoDir, 'examples', 'norrow', 'dist', 'ios'),
    join(repoDir, 'examples', 'norrow', 'dist', 'windows'),
    join(repoDir, 'examples', 'norrow', 'dist', 'android'),
    join(repoDir, 'benchmarks', 'ios-device', 'BenchAssets', 'octane-norrow'),
  ];

  // Prefer a candidate whose frame.baked already strictly matches the current schema & kind table.
  const strictSrcDir = candidates.find((d) => {
    const f = join(d, 'frame.baked');
    return existsSync(f) && isStrictCurrentBaked(readFileSync(f));
  });

  // Never overwrite an already-valid committed vN sample with a stale dist/ build from an older version.
  const existingValid = existsSync(bakedOut) && isStrictCurrentBaked(readFileSync(bakedOut));
  const srcDir =
    strictSrcDir ?? (existingValid ? undefined : candidates.find((d) => existsSync(join(d, 'frame.baked'))));

  if (srcDir) {
    const raw = readFileSync(join(srcDir, 'frame.baked'));
    const normalized = normalizeCurrentBaked(raw);
    if (!normalized) {
      const h = parseBakedHeader(raw);
      throw new Error(
        `Norrow frame.baked at ${srcDir} is incompatible (got styleSchema=${h?.styleSchema}, kindTable=${h?.kindTable}; expected styleSchema=${STYLE_SCHEMA_VERSION}, kindTable=${KIND_TABLE_VERSION}). Rebuild examples/norrow.`,
      );
    }
    writeFileSync(bakedOut, normalized);
    const srcAssets = join(srcDir, 'assets');
    if (existsSync(srcAssets)) {
      for (const file of readdirSync(srcAssets)) {
        if (/\.(jpg|jpeg|png|webp|svg)$/i.test(file)) {
          copyFileSync(join(srcAssets, file), join(norrowAssetsOut, file));
        }
      }
    }
  } else if (existsSync(bakedOut)) {
    const raw = readFileSync(bakedOut);
    const normalized = normalizeCurrentBaked(raw);
    if (!normalized) {
      const h = parseBakedHeader(raw);
      throw new Error(
        `Committed ${bakedOut} is incompatible (got styleSchema=${h?.styleSchema}, kindTable=${h?.kindTable}; expected styleSchema=${STYLE_SCHEMA_VERSION}, kindTable=${KIND_TABLE_VERSION}). Rebuild examples/norrow.`,
      );
    }
    if (normalized !== raw) writeFileSync(bakedOut, normalized);
  } else {
    throw new Error(
      'Real Norrow frame.baked not found. Build examples/norrow or keep docs/public/studio/samples/norrow/frame.baked.',
    );
  }

  return { bytes: readFileSync(bakedOut).byteLength };
}

async function verifySamplesWithWasm(manifest: Array<{ id: string; url: string; bytes: number }>): Promise<void> {
  const wasmBytes = readFileSync(wasmOut);
  let memRef: WebAssembly.Memory | null = null;
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    env: {
      env_measure_text(
        _ptr: number,
        len: number,
        fontSize: number,
        _weight: number,
        maxLines: number,
        maxW: number,
        outWPtr: number,
        outHPtr: number,
      ) {
        if (!memRef) return;
        const charW = Math.max(4, fontSize * 0.52);
        const rawW = len * charW;
        const limitW = Number.isFinite(maxW) && maxW > 0 ? maxW : Infinity;
        const lines = limitW < Infinity ? Math.max(1, Math.ceil(rawW / limitW)) : 1;
        const clampedLines = maxLines > 0 ? Math.min(lines, maxLines) : lines;
        const outW = clampedLines > 1 && Number.isFinite(limitW) ? limitW : Math.min(rawW, limitW);
        const outH = clampedLines * Math.ceil(fontSize * 1.25);
        const dv = new DataView(memRef.buffer);
        dv.setFloat32(outWPtr, outW, true);
        dv.setFloat32(outHPtr, outH, true);
      },
    },
  });
  const exp = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    wasm_alloc: (size: number) => number;
    wasm_dealloc: (ptr: number, size: number) => void;
    studio_create: () => number;
    studio_destroy: (s: number) => void;
    studio_load_baked: (s: number, bp: number, bl: number, pp: number, pl: number) => number;
    studio_commit: (
      s: number,
      w: number,
      h: number,
      dpr: number,
      dark: number,
      rtl: number,
      st: number,
      sr: number,
      sb: number,
      sl: number,
    ) => number;
    studio_set_scroll: (s: number, nodeId: number, sx: number, sy: number) => number;
    studio_get_snapshot_ptr: (s: number) => number;
    studio_get_snapshot_len: (s: number) => number;
    studio_get_error_ptr: (s: number) => number;
    studio_get_error_len: (s: number) => number;
  };
  memRef = exp.memory;
  const td = new TextDecoder();
  const readStr = (ptr: number, len: number) => td.decode(new Uint8Array(exp.memory.buffer, ptr, len));
  const session = exp.studio_create();
  try {
    for (const item of manifest) {
      const rel = item.url.replace(/^\/studio\//, '');
      const full = join(outDir, rel);
      const buf = readFileSync(full);
      const hdr = parseBakedHeader(buf);
      if (!hdr || hdr.styleSchema !== STYLE_SCHEMA_VERSION || hdr.kindTable !== KIND_TABLE_VERSION) {
        throw new Error(
          `studio wasm verify: sample "${item.id}" header mismatch (got styleSchema=${hdr?.styleSchema}, kindTable=${hdr?.kindTable}; expected ${STYLE_SCHEMA_VERSION}/${KIND_TABLE_VERSION})`,
        );
      }
      const ptr = exp.wasm_alloc(buf.byteLength);
      try {
        new Uint8Array(exp.memory.buffer, ptr, buf.byteLength).set(buf);
        const rc = exp.studio_load_baked(session, ptr, buf.byteLength, 0, 0);
        if (rc !== 0) {
          const msg = readStr(exp.studio_get_error_ptr(session), exp.studio_get_error_len(session));
          throw new Error(`studio wasm verify: sample "${item.id}" failed studio_load_baked (${rc}): ${msg}`);
        }
      } finally {
        exp.wasm_dealloc(ptr, buf.byteLength);
      }
      // Verify commit across iPhone 16 (light + dark) and iPhone Duo Unfolded (951x669)
      for (const [w, h, dark, st, sr, sb, sl] of [
        [393, 852, 0, 59, 0, 34, 0],
        [393, 852, 1, 59, 0, 34, 0],
        [951, 669, 0, 24, 44, 21, 0],
      ] as const) {
        const crc = exp.studio_commit(session, w, h, 2, dark, 0, st, sr, sb, sl);
        if (crc !== 0) {
          const msg = readStr(exp.studio_get_error_ptr(session), exp.studio_get_error_len(session));
          throw new Error(`studio wasm verify: sample "${item.id}" commit ${w}x${h} failed (${crc}): ${msg}`);
        }
      }
      const snap = JSON.parse(readStr(exp.studio_get_snapshot_ptr(session), exp.studio_get_snapshot_len(session))) as {
        paint: unknown[];
        scrollContainers: Array<{ nodeId: number; contentHeight: number; viewportHeight: number }>;
      };
      if (!Array.isArray(snap.paint) || snap.paint.length === 0) {
        throw new Error(`studio wasm verify: sample "${item.id}" produced empty paint list`);
      }
      const scrollable = snap.scrollContainers?.find((c) => c.contentHeight > c.viewportHeight + 1);
      if (scrollable) {
        const src = exp.studio_set_scroll(session, scrollable.nodeId, 0, 120);
        if (src !== 0) {
          throw new Error(`studio wasm verify: sample "${item.id}" studio_set_scroll failed (${src})`);
        }
      }
    }
  } finally {
    exp.studio_destroy(session);
  }
  console.log(`studio wasm verify: all ${manifest.length} samples passed strict WASM load/commit/scroll`);
}

function writeSamples() {
  // Remove obsolete synthetic samples if present
  rmSync(join(samplesDir, 'norrow-shop.baked'), { force: true });
  rmSync(join(samplesDir, 'ios-swiftui-connect.baked'), { force: true });
  rmSync(join(samplesDir, 'market-ticker.baked'), { force: true });

  const norrow = copyRealNorrowSample();
  const generated: Array<{
    id: string;
    name: string;
    subtitle: string;
    file: string;
    assetsBaseUrl?: string;
    defaultPreset?: string;
    exampleQueries?: Array<{ label: string; params: Record<string, string> }>;
    data: Uint8Array;
  }> = [
    {
      id: 'product-detail',
      name: 'Product Detail',
      subtitle: 'Route :id + query ?color, ?size, ?promo live substitution',
      file: 'product-detail.baked',
      assetsBaseUrl: '/studio/samples/norrow/assets/',
      defaultPreset: 'iphone-16',
      exampleQueries: [
        {
          label: 'Sand · Large · SPRING15',
          params: {
            'params.id': 'NRW-815',
            'search.color': 'Sand',
            'search.size': 'Large',
            'search.promo': 'SPRING15',
          },
        },
        {
          label: 'Slate · Small · VIP30',
          params: { 'params.id': 'NRW-901', 'search.color': 'Slate', 'search.size': 'Small', 'search.promo': 'VIP30' },
        },
      ],
      data: buildProductDetailSample(),
    },
    {
      id: 'ios-swiftui',
      name: 'iOS SwiftUI Screen',
      subtitle: 'Baked SwiftUi tree + hidden BottomSheet',
      file: 'ios-swiftui.baked',
      defaultPreset: 'iphone-16',
      data: buildSwiftUiSample(),
    },
  ];

  for (const s of generated) {
    writeFileSync(join(samplesDir, s.file), s.data);
  }

  const manifest = [
    {
      id: 'norrow',
      name: 'Norrow',
      subtitle: 'Real examples/norrow Octane app · NativeHeader + Photos + Dark Mode',
      url: '/studio/samples/norrow/frame.baked',
      assetsBaseUrl: '/studio/samples/norrow/assets/',
      defaultPreset: 'iphone-16',
      bytes: norrow.bytes,
    },
    ...generated.map(({ id, name, subtitle, file, assetsBaseUrl, defaultPreset, exampleQueries, data }) => ({
      id,
      name,
      subtitle,
      url: `/studio/samples/${file}`,
      ...(assetsBaseUrl ? { assetsBaseUrl } : {}),
      ...(defaultPreset ? { defaultPreset } : {}),
      ...(exampleQueries ? { exampleQueries } : {}),
      bytes: data.byteLength,
    })),
  ];
  writeFileSync(join(samplesDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`studio samples: wrote ${manifest.length} baked samples (default: Norrow) -> ${samplesDir}`);
  return manifest;
}

buildWasm();
const manifest = writeSamples();
await verifySamplesWithWasm(manifest);
