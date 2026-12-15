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
const { encodeBaked } = (await import(bakedFormatUrl)) as {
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
  const targetDir = process.env.CARGO_TARGET_DIR ? resolve(repoDir, process.env.CARGO_TARGET_DIR) : join(rustDir, 'target');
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

function buildMarketTickerSample(): Uint8Array {
  const css = `
:root {
  --bg: #f8fafc;
  --card: #ffffff;
  --ink: #0f172a;
  --muted: #64748b;
  --border: rgba(15, 23, 42, 0.08);
  --up-bg: rgba(22, 163, 74, 0.12);
  --up-fg: #15803d;
  --dn-bg: rgba(220, 38, 38, 0.12);
  --dn-fg: #b91c1c;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #090b10;
    --card: #12151e;
    --ink: #f8fafc;
    --muted: #8b95a7;
    --border: rgba(255, 255, 255, 0.08);
    --up-bg: rgba(34, 197, 94, 0.16);
    --up-fg: #4ade80;
    --dn-bg: rgba(248, 113, 113, 0.16);
    --dn-fg: #f87171;
  }
}
body { margin: 0; background-color: var(--bg); color: var(--ink); }
* { box-sizing: border-box; }
p { margin: 0; }
.screen { display: flex; flex-direction: column; height: 100vh; background-color: var(--bg); }
.top {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 20px 18px 14px 18px;
  border-bottom: 1px solid var(--border);
  background-color: var(--card);
}
.eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.8px; color: var(--muted); text-transform: uppercase; }
.balance { font-size: 28px; font-weight: 700; color: var(--ink); }
.sub { font-size: 13px; color: var(--up-fg); font-weight: 600; }
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px;
  height: 68px;
  background-color: var(--card);
  border-bottom: 1px solid var(--border);
}
.left { display: flex; flex-direction: column; gap: 2px; width: 106px; }
.sym { font-size: 15px; font-weight: 700; color: var(--ink); }
.name { font-size: 12px; color: var(--muted); }
.right { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; width: 100px; }
.price { font-size: 14px; font-weight: 600; color: var(--ink); }
.chg-up { padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 700; background-color: var(--up-bg); color: var(--up-fg); }
.chg-dn { padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 700; background-color: var(--dn-bg); color: var(--dn-fg); }
`.trim();

  const coins = [
    ['BTC', 'Bitcoin', '$96,420', '+2.84%', true, [92.1, 93.0, 92.4, 94.2, 95.1, 94.8, 96.4]],
    ['ETH', 'Ethereum', '$3,412', '+1.62%', true, [3.31, 3.35, 3.33, 3.38, 3.4, 3.39, 3.41]],
    ['SOL', 'Solana', '$214.80', '+5.19%', true, [198, 202, 200, 206, 209, 212, 214.8]],
    ['AVAX', 'Avalanche', '$42.15', '-1.24%', false, [43.2, 43.0, 42.8, 42.9, 42.5, 42.3, 42.15]],
    ['LINK', 'Chainlink', '$24.60', '+3.40%', true, [23.4, 23.6, 23.5, 24.0, 24.1, 24.4, 24.6]],
    ['DOT', 'Polkadot', '$8.12', '-0.78%', false, [8.25, 8.2, 8.19, 8.22, 8.16, 8.14, 8.12]],
    ['ARB', 'Arbitrum', '$1.18', '+4.12%', true, [1.11, 1.12, 1.13, 1.15, 1.14, 1.16, 1.18]],
    ['SUI', 'Sui Network', '$4.42', '+6.25%', true, [4.05, 4.12, 4.18, 4.21, 4.3, 4.35, 4.42]],
  ] as const;

  const root = {
    children: [
      toMockNode({
        tag: 'div',
        className: 'screen',
        children: [
          {
            tag: 'div',
            className: 'top',
            children: [
              { tag: 'span', className: 'eyebrow', text: 'SIGNAL ENGINE · 20 HZ WATCHLIST' },
              { tag: 'p', className: 'balance', text: '$142,890.40' },
              { tag: 'span', className: 'sub', text: '+$3,412.18 (+2.45%) today' },
            ],
          },
          {
            tag: 'List',
            styles: [
              [keyId('flex'), 1, 0],
              [keyId('listItemCount'), coins.length, 0],
              [keyId('listItemHeight'), 68, 0],
            ],
            children: coins.map(([sym, name, price, chg, up, pts]) => ({
              tag: 'div',
              className: 'row',
              handlers: 1,
              children: [
                {
                  tag: 'div',
                  className: 'left',
                  children: [
                    { tag: 'p', className: 'sym', text: sym },
                    { tag: 'p', className: 'name', text: name },
                  ],
                },
                {
                  tag: 'Chart',
                  floats: [...pts],
                  styles: [
                    [keyId('width'), 110, 0],
                    [keyId('height'), 34, 0],
                    [keyId('lineColor'), up ? 0xff16a34a : 0xffdc2626, 0],
                  ],
                },
                {
                  tag: 'div',
                  className: 'right',
                  children: [
                    { tag: 'p', className: 'price', text: price },
                    { tag: 'span', className: up ? 'chg-up' : 'chg-dn', text: chg },
                  ],
                },
              ],
            })),
          },
        ],
      }),
    ],
  };

  return encodeBaked(root, { cssSource: css, hbcIdentity: 0x434f494e4c495354n, refWidth: 390, refHeight: 844 });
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
  magic: string;
  version: number;
  nodeCount: number;
  styleSchema: number;
  kindTable: number;
  maxKind: number;
}

function parseBakedHeader(buf: Buffer): ParsedBakedHeader | null {
  if (buf.byteLength < 80) return null;
  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic !== 'BN2B') return null;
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
  return { magic, version, nodeCount, styleSchema, kindTable, maxKind };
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

  const norrow = copyRealNorrowSample();
  const generated: Array<{
    id: string;
    name: string;
    subtitle: string;
    file: string;
    defaultPreset?: string;
    data: Uint8Array;
  }> = [
    {
      id: 'market-ticker',
      name: 'Market Ticker',
      subtitle: 'Virtualized List + Chart sparklines + Dark CSS',
      file: 'market-ticker.baked',
      data: buildMarketTickerSample(),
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
    ...generated.map(({ id, name, subtitle, file, defaultPreset, data }) => ({
      id,
      name,
      subtitle,
      url: `/studio/samples/${file}`,
      ...(defaultPreset ? { defaultPreset } : {}),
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
