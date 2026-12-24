// Builds the Rust `bake-core` WebAssembly preview engine (`bake-wasm`) for Bake Studio
// and generates deterministic sample `.baked` snapshots under `docs/public/studio/`.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(docsDir, '..');

// Dynamic runtime import keeps untyped JS files under packages/core/src/signal out of docs's strict TS graph.
const bakedFormatUrl = pathToFileURL(join(repoDir, 'packages', 'core', 'src', 'signal', 'baked-format.js')).href;
const styleKeysUrl = pathToFileURL(join(repoDir, 'packages', 'core', 'src', 'signal', 'style-keys.js')).href;
const { BAKED_MAGIC, BAKED_VERSION, HEADER_SIZE, NODE_ROW_SIZE, encodeBaked } = (await import(bakedFormatUrl)) as {
  BAKED_MAGIC: number;
  BAKED_VERSION: number;
  HEADER_SIZE: number;
  NODE_ROW_SIZE: number;
  encodeBaked: (
    rootNode: unknown,
    options?: { cssSource?: string; flags?: number; hbcIdentity?: bigint; refWidth?: number; refHeight?: number },
  ) => Uint8Array;
};
const { CUSTOM_TYPE, KIND_TABLE_VERSION, STYLE_KEY, STYLE_SCHEMA_VERSION, resolveSignalTag } = (await import(
  styleKeysUrl
)) as {
  CUSTOM_TYPE: { Header: number; SwiftUi: number };
  KIND_TABLE_VERSION: number;
  STYLE_KEY: Record<string, number>;
  STYLE_SCHEMA_VERSION: number;
  resolveSignalTag: (tag: string, props: NodeSpec) => { tag: number; customTypeId: number };
};
const rustDir = join(repoDir, 'native', 'rust');
const outDir = join(docsDir, 'public', 'studio');
const wasmOut = join(outDir, 'bake-core.wasm');
const noticesOut = join(outDir, 'THIRD_PARTY_NOTICES.txt');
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
  if (
    existsSync(wasmOut) &&
    existsSync(noticesOut) &&
    existsSync(stampFile) &&
    readFileSync(stampFile, 'utf8').trim() === digest
  ) {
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

  // Panic messages carry source paths: the published file must not name the builder's home folder.
  const rustFlags = [
    ...(process.env.RUSTFLAGS?.split(' ').filter(Boolean) ?? []),
    `--remap-path-prefix=${homedir()}=~`,
  ];
  const env = { ...loadMsvcEnv(), CARGO_ENCODED_RUSTFLAGS: rustFlags.join('\x1f') };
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
  // THIRD_PARTY_NOTICES.txt and .json next to it: the crates of this build and the Rust standard library.
  execFileSync(process.execPath, [join(repoDir, 'tools', 'release', 'studio-notices.ts'), '--write'], {
    cwd: repoDir,
    env,
    stdio: 'inherit',
  });
  mkdirSync(dirname(stampFile), { recursive: true });
  writeFileSync(stampFile, `${digest}\n`);
  console.log(`studio wasm: built -> ${wasmOut}`);
}

// ---------------------------------------------------------------------------
// 2. Generate deterministic built-in sample `.baked` files
// ---------------------------------------------------------------------------

const keyId = (name: string): number => {
  const id = STYLE_KEY[name];
  if (id === undefined) throw new Error(`Unknown BakeNative style key: ${name}`);
  return id;
};

interface NodeSpec {
  tag: string;
  customTypeId?: number;
  className?: string;
  text?: string;
  customPayload?: string;
  imageSrc?: string;
  floats?: number[];
  handlers?: number;
  styles?: Array<[number, number, number?]>;
  children?: NodeSpec[];
}

function toMockNode(spec: NodeSpec): unknown {
  const { tag, children, ...props } = spec;
  const { tag: kind, customTypeId } = resolveSignalTag(tag, spec);
  return { ...props, kind, customTypeId, children: children?.map(toMockNode) };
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
  --skel: #e7e2da;
  --skel-soft: #efeae2;
  --ink: #1c1917;
  --muted: #675e56;
  --border: rgba(28, 25, 23, 0.08);
  --accent: #b4421c;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #121110;
    --card: #1b1917;
    --skel: #2c2824;
    --skel-soft: #24201d;
    --ink: #f5f2ee;
    --muted: #a69d95;
    --border: rgba(255, 255, 255, 0.08);
    --accent: #ff8956;
  }
}
body { margin: 0; background-color: var(--bg); color: var(--ink); }
* { box-sizing: border-box; }
.screen { display: flex; flex-direction: column; height: 100vh; background-color: var(--bg); }
.content { display: flex; flex-direction: column; gap: 16px; padding: 16px 18px 36px 18px; }
.hero {
  width: 100%;
  height: 240px;
  border-radius: 16px;
  object-fit: cover;
  background-color: var(--skel);
}
.title {
  width: 100%;
  min-height: 28px;
  font-size: 22px;
  font-weight: 700;
  color: var(--ink);
  line-height: 28px;
}
.skel-price { width: 96px; height: 22px; border-radius: 7px; background-color: var(--skel); }
.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: 14px;
  background-color: var(--card);
  border: 1px solid var(--border);
}
.skel-line { width: 100%; height: 12px; border-radius: 6px; background-color: var(--skel-soft); }
.skel-line-md { width: 82%; height: 12px; border-radius: 6px; background-color: var(--skel-soft); }
.skel-line-sm { width: 58%; height: 12px; border-radius: 6px; background-color: var(--skel-soft); }
.skel-block { width: 100%; height: 140px; border-radius: 10px; background-color: var(--skel-soft); }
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
`.trim();

  const DEFAULT_PRODUCT_IMAGE = 'https://picsum.photos/seed/bake-pack/800/600';
  const titleTok = bakedToken('search.title', '');
  const imageTok = bakedToken('search.image', DEFAULT_PRODUCT_IMAGE);

  const root = {
    children: [
      toMockNode({
        tag: 'View',
        className: 'screen',
        children: [
          {
            tag: 'Custom',
            customTypeId: CUSTOM_TYPE.Header,
            handlers: 1,
            customPayload: JSON.stringify({
              title: 'Product Detail',
              largeTitle: false,
            }),
          },
          {
            tag: 'ScrollView',
            handlers: 2,
            styles: [[keyId('flex'), 1, 0]],
            children: [
              {
                tag: 'View',
                className: 'content',
                children: [
                  { tag: 'Image', className: 'hero', imageSrc: imageTok },
                  { tag: 'Text', className: 'title', text: titleTok },
                  { tag: 'View', className: 'skel-price' },
                  {
                    tag: 'View',
                    className: 'cta',
                    handlers: 1,
                    children: [{ tag: 'Text', className: 'cta-label', text: 'Add to Bag' }],
                  },
                  {
                    tag: 'View',
                    className: 'card',
                    children: [
                      { tag: 'View', className: 'skel-line' },
                      { tag: 'View', className: 'skel-line-md' },
                      { tag: 'View', className: 'skel-line-sm' },
                    ],
                  },
                  {
                    tag: 'View',
                    className: 'card',
                    children: [
                      { tag: 'View', className: 'skel-block' },
                      { tag: 'View', className: 'skel-line' },
                      { tag: 'View', className: 'skel-line-sm' },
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
                  footer: 'Every control maps to a native SwiftUI view on iOS.',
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
        tag: 'Custom',
        customTypeId: CUSTOM_TYPE.SwiftUi,
        customPayload: JSON.stringify(hostTree),
        styles: [
          [keyId('width'), 100, 1],
          [keyId('height'), 100, 1],
        ],
      }),
      toMockNode({
        tag: 'Custom',
        customTypeId: CUSTOM_TYPE.SwiftUi,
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

function isStrictCurrentBaked(buf: Buffer): boolean {
  if (buf.byteLength < HEADER_SIZE || buf.readUInt32LE(0) !== BAKED_MAGIC) return false;
  const nodesOffset = buf.readUInt32LE(32);
  const nodeCount = buf.readUInt32LE(8);
  return (
    buf.readUInt16LE(4) === BAKED_VERSION &&
    buf.readUInt16LE(12) === STYLE_SCHEMA_VERSION &&
    buf.readUInt16LE(14) === KIND_TABLE_VERSION &&
    nodesOffset >= HEADER_SIZE &&
    nodesOffset + nodeCount * NODE_ROW_SIZE <= buf.byteLength
  );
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

  // Kind indices changed in v4. Only copy a matching frame, or reuse the current checked-in sample.
  for (const dir of [...candidates, norrowOutDir]) {
    const frame = join(dir, 'frame.baked');
    if (!existsSync(frame)) continue;
    const data = readFileSync(frame);
    if (!isStrictCurrentBaked(data)) continue;
    if (dir === norrowOutDir) return { bytes: data.byteLength };
    writeFileSync(bakedOut, data);
    const assets = join(dir, 'assets');
    for (const file of existsSync(assets) ? readdirSync(assets) : []) {
      if (/\.(jpg|jpeg|png|webp|svg)$/i.test(file)) {
        copyFileSync(join(assets, file), join(norrowAssetsOut, file));
      }
    }
    return { bytes: data.byteLength };
  }
  throw new Error(
    `No compatible Norrow frame.baked (styleSchema=${STYLE_SCHEMA_VERSION}, kindTable=${KIND_TABLE_VERSION}). Rebuild examples/norrow.`,
  );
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
      if (!isStrictCurrentBaked(buf)) {
        throw new Error(
          `studio wasm verify: sample "${item.id}" requires format=${BAKED_VERSION}, styleSchema=${STYLE_SCHEMA_VERSION}, kindTable=${KIND_TABLE_VERSION}`,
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
  const generated = [
    {
      id: 'product-detail',
      name: 'Product Detail',
      subtitle: 'Default Picsum image + skeleton title · edit ?title and ?image live',
      file: 'product-detail.baked',
      defaultPreset: 'iphone-16',
      exampleQueries: [
        {
          label: 'Alpine Canvas Pack',
          params: {
            'search.title': 'Alpine Canvas Pack',
            'search.image': 'https://picsum.photos/seed/bake-pack/800/600',
          },
        },
        {
          label: 'Minimal Desk Lamp',
          params: {
            'search.title': 'Minimal Desk Lamp',
            'search.image': 'https://picsum.photos/seed/bake-lamp/800/600',
          },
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
    ...generated.map(({ id, name, subtitle, file, defaultPreset, exampleQueries, data }) => ({
      id,
      name,
      subtitle,
      url: `/studio/samples/${file}`,
      defaultPreset,
      exampleQueries,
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
