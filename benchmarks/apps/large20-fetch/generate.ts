/**
 * Fair 20-screen Cold Start + Frame-0 `fetch()` comparison generator.
 *
 * Generates structurally identical 20-screen React apps (72,000 indexed SKUs total;
 * 3,600 per screen, 1,000 deterministic seed rows per screen) for:
 *   1. Bake Native (`@bake-native/react` + `@bake-native/react-router`)
 *   2. React Native (Fabric + Hermes)
 *
 * Both apps render the exact same initial Screen00 skeleton and call the exact same
 * standard React `useEffect(() => { fetch(apiUrl) ... }, [])` with zero custom
 * prefetch APIs.
 *
 * Usage:
 *   node benchmarks/apps/large20-fetch/generate.ts --bake <outDir> --rn <outDir> [--api http://127.0.0.1:4173/api/catalog]
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export const DEFAULT_SCREEN_COUNT = 20;
export const DEFAULT_ITEMS_PER_SCREEN = 3600;
export const DEFAULT_STATIC_ROWS = 1000;
export const DEFAULT_API_URL = 'http://127.0.0.1:4173/api/catalog';

export function makeHeavyCatalogSource(
  count: number,
  seedOffset: number,
  exportName: string,
  staticRowCount = DEFAULT_STATIC_ROWS,
): string {
  const words = [
    'ceramic',
    'linen',
    'oak',
    'stoneware',
    'merino',
    'canvas',
    'walnut',
    'brass',
    'copper',
    'leather',
    'bamboo',
    'cotton',
    'wool',
    'steel',
    'glass',
    'felt',
  ];
  const staticRows: string[] = [];
  for (let i = 0; i < staticRowCount; i++) {
    const w1 = words[(i + seedOffset) % words.length];
    const w2 = words[(i * 3 + seedOffset) % words.length];
    staticRows.push(
      `["sku-${seedOffset}-${i}","${w1} ${w2} edition ${i}","Studio ${i % 19}","Crafted ${w1} piece #${i} designed for daily use with durable ${w2} finish",${24 + (i % 180)}]`,
    );
  }
  return `
const SEED_ROWS = [${staticRows.join(',')}];
function buildIndex() {
  let seed = ${7741 + seedOffset};
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const items = [];
  const index = Object.create(null);
  for (let i = 0; i < ${count}; i++) {
    const base = SEED_ROWS[i % SEED_ROWS.length];
    const title = base[1] + ' #' + i;
    const price = Math.round(base[4] * (0.8 + rnd() * 0.6));
    const item = { id: 'p' + i, title, maker: base[2], price };
    items.push(item);
    const toks = title.toLowerCase().split(' ');
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      if (!index[t]) index[t] = [];
      index[t].push(i);
    }
  }
  return { items, index };
}
const BUILT = buildIndex();
export function ${exportName}(query) {
  const q = String(query || 'ceramic').toLowerCase();
  const hits = BUILT.index[q] || [];
  return {
    total: BUILT.items.length,
    matches: hits.length,
    sample: BUILT.items.slice(0, 6),
  };
}
`;
}

function writeFiles(root: string, files: Record<string, string>) {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

export interface Large20FetchOptions {
  screenCount?: number;
  itemsPerScreen?: number;
  apiUrl?: string;
}

export function generateLarge20FetchBakeReact(outDir: string, opts: Large20FetchOptions = {}): void {
  const screenCount = opts.screenCount ?? DEFAULT_SCREEN_COUNT;
  const itemsPerScreen = opts.itemsPerScreen ?? DEFAULT_ITEMS_PER_SCREEN;
  const apiUrl = opts.apiUrl ?? DEFAULT_API_URL;

  const files: Record<string, string> = {
    'package.json': JSON.stringify(
      {
        name: 'bench-large20-fetch-bake-react',
        type: 'module',
        dependencies: {
          '@bake-native/react': 'workspace:*',
          react: '*',
          '@bake-native/react-router': '*',
          '@bake-native/screens': '*',
        },
      },
      null,
      2,
    ),
    'bake.config.ts': "export default { targets: ['ios', 'android'] };\n",
  };

  const imports: string[] = [];
  const routes: string[] = [];

  for (let s = 0; s < screenCount; s++) {
    const name = `Screen${String(s).padStart(2, '0')}`;
    const heavy = makeHeavyCatalogSource(itemsPerScreen, s * 13 + 1, `search${name}`);

    if (s === 0) {
      files[`src/screens/${name}.tsx`] = `import { useEffect, useState } from 'react';
import { Text, View } from '@bake-native/react';
${heavy}
const DATA_0 = searchScreen00('oak');
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

interface CatalogItem {
  id: string;
  title: string;
  maker: string;
  price: number;
  stock: string;
  low: boolean;
}

interface CatalogPayload {
  reqId: number;
  bannerTitle: string;
  bannerSub: string;
  rttMs: number;
  items: CatalogItem[];
}

export default function Screen00() {
  const [feed, setFeed] = useState<CatalogPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('${apiUrl}', { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json() as Promise<CatalogPayload>;
      })
      .then((data) => {
        if (!cancelled) setFeed(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={{ flexDirection: 'column', gap: 12, paddingTop: 18, paddingBottom: 20, paddingLeft: 16, paddingRight: 16, backgroundColor: '#ffffff' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ paddingTop: 4, paddingBottom: 4, paddingLeft: 10, paddingRight: 10, borderRadius: 999, backgroundColor: '#f1f5f9' }}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569' }}>
            {'${screenCount} SCREENS · ' + String(DATA_0.total * ${screenCount}).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + ' SKUS'}
          </Text>
        </View>
        <View style={{ paddingTop: 4, paddingBottom: 4, paddingLeft: 10, paddingRight: 10, borderRadius: 999, backgroundColor: feed ? '#dcfce7' : '#fef3c7' }}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: feed ? '#166534' : '#92400e' }}>
            {feed ? 'LIVE DATA READY' : 'LOADING API...'}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'column', gap: 2 }}>
        <Text style={{ fontSize: 24, fontWeight: '700', color: '#0f172a' }}>Live Catalog</Text>
        <Text style={{ fontSize: 13, color: '#64748b' }}>
          {feed ? 'Fetched live inventory from /api/catalog' : 'Fetching live inventory from /api/catalog'}
        </Text>
      </View>

      {feed ? (
        <View style={{ flexDirection: 'column', gap: 6, padding: 16, borderRadius: 14, backgroundColor: '#0f172a' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 11, fontWeight: '700', color: '#34d399' }}>FEATURED DROP · LIVE</Text>
            <View style={{ paddingTop: 2, paddingBottom: 2, paddingLeft: 8, paddingRight: 8, borderRadius: 999, backgroundColor: '#065f46' }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#a7f3d0' }}>{feed.rttMs + 'ms API'}</Text>
            </View>
          </View>
          <Text style={{ fontSize: 19, fontWeight: '700', color: '#ffffff' }}>{feed.bannerTitle}</Text>
          <Text style={{ fontSize: 12, color: '#cbd5e1' }}>{feed.bannerSub}</Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'column', gap: 10, padding: 16, borderRadius: 14, backgroundColor: '#f1f5f9' }}>
          <View style={{ width: 120, height: 10, borderRadius: 5, backgroundColor: '#cbd5e1' }} />
          <View style={{ width: 210, height: 18, borderRadius: 6, backgroundColor: '#cbd5e1' }} />
          <View style={{ width: 250, height: 12, borderRadius: 5, backgroundColor: '#e2e8f0' }} />
        </View>
      )}

      <View style={{ flexDirection: 'column', gap: 9 }}>
        {feed
          ? feed.items.map((item) => (
              <View
                key={item.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 12,
                  paddingBottom: 12,
                  paddingLeft: 14,
                  paddingRight: 14,
                  borderRadius: 12,
                  backgroundColor: '#f8fafc',
                  borderWidth: 1,
                  borderStyle: 'solid',
                  borderColor: '#e2e8f0',
                }}
              >
                <View style={{ flexDirection: 'column', gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: '#0f172a' }}>{item.title}</Text>
                  <Text style={{ fontSize: 12, color: '#64748b' }}>{item.maker + ' · ' + item.stock}</Text>
                </View>
                <View style={{ paddingTop: 5, paddingBottom: 5, paddingLeft: 10, paddingRight: 10, borderRadius: 8, backgroundColor: item.low ? '#fef3c7' : '#dcfce7' }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: item.low ? '#92400e' : '#166534' }}>{'$' + item.price}</Text>
                </View>
              </View>
            ))
          : SKELETON_ROWS.map((idx) => (
              <View
                key={idx}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 13,
                  paddingBottom: 13,
                  paddingLeft: 14,
                  paddingRight: 14,
                  borderRadius: 12,
                  backgroundColor: '#f8fafc',
                  borderWidth: 1,
                  borderStyle: 'solid',
                  borderColor: '#e2e8f0',
                }}
              >
                <View style={{ flexDirection: 'column', gap: 7 }}>
                  <View style={{ width: 165, height: 13, borderRadius: 6, backgroundColor: '#e2e8f0' }} />
                  <View style={{ width: 120, height: 10, borderRadius: 5, backgroundColor: '#f1f5f9' }} />
                </View>
                <View style={{ width: 48, height: 26, borderRadius: 8, backgroundColor: '#e2e8f0' }} />
              </View>
            ))}
      </View>
    </View>
  );
}
`;
    } else {
      files[`src/screens/${name}.tsx`] = `import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
${heavy}
const DATA_${s} = search${name}('oak');
export default function ${name}() {
  const [count, setCount] = useState(0);
  return (
    <View style={{ flexDirection: 'column', gap: 12, padding: 16, backgroundColor: '#ffffff' }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: '#0f172a' }}>{'Catalog · ${name}'}</Text>
      <Text style={{ fontSize: 13, color: '#64748b' }}>{DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
      <Pressable style={{ padding: 12, borderRadius: 10, backgroundColor: '#0f172a' }} onPress={() => setCount((c) => c + 1)}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: '#ffffff' }}>{'Count: ' + count}</Text>
      </Pressable>
      <View style={{ flexDirection: 'column', gap: 8 }}>
        {DATA_${s}.sample.map((item: any) => (
          <View key={item.id} style={{ padding: 10, borderRadius: 10, backgroundColor: '#f8fafc' }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: '#0f172a' }}>{item.title}</Text>
            <Text style={{ fontSize: 12, color: '#64748b' }}>{item.maker + ' · $' + item.price}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
`;
    }

    imports.push(`import ${name} from './screens/${name}';`);
    routes.push(`  route('/screen-${s}', { component: ${name}${s === 0 ? ', default: true' : ''} }),`);
  }

  files['src/App.tsx'] = `import { createRouter, route, RouterProvider } from '@bake-native/react-router';
${imports.join('\n')}
const appRouter = createRouter([
${routes.join('\n')}
]);
export default function App() {
  return <RouterProvider router={appRouter} />;
}
`;

  writeFiles(outDir, files);
  symlinkSync(join(REPO, 'node_modules'), join(outDir, 'node_modules'), 'junction');
}

export function generateLarge20FetchReactNative(outDir: string, opts: Large20FetchOptions = {}): void {
  const screenCount = opts.screenCount ?? DEFAULT_SCREEN_COUNT;
  const itemsPerScreen = opts.itemsPerScreen ?? DEFAULT_ITEMS_PER_SCREEN;
  const apiUrl = opts.apiUrl ?? DEFAULT_API_URL;

  const files: Record<string, string> = {};
  const imports: string[] = [];
  const entries: string[] = [];

  for (let s = 0; s < screenCount; s++) {
    const name = `Screen${String(s).padStart(2, '0')}`;
    const heavy = makeHeavyCatalogSource(itemsPerScreen, s * 13 + 1, `search${name}`);
    files[`large20fetch/${name}Data.js`] = heavy;

    if (s === 0) {
      files[`large20fetch/${name}.tsx`] = `import React, { useEffect, useState } from 'react';
import { StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
// @ts-ignore untyped JS module
import { searchScreen00 } from './Screen00Data.js';

const DATA_0 = searchScreen00('oak');
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

interface CatalogItem {
  id: string;
  title: string;
  maker: string;
  price: number;
  stock: string;
  low: boolean;
}

interface CatalogPayload {
  reqId: number;
  bannerTitle: string;
  bannerSub: string;
  rttMs: number;
  items: CatalogItem[];
}

export function Screen00() {
  const [feed, setFeed] = useState<CatalogPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('${apiUrl}', { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json() as Promise<CatalogPayload>;
      })
      .then((data) => {
        if (!cancelled) setFeed(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      <View style={styles.topRow}>
        <View style={styles.eyebrowPill}>
          <Text style={styles.eyebrowText}>
            {'${screenCount} SCREENS · ' + String(DATA_0.total * ${screenCount}).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + ' SKUS'}
          </Text>
        </View>
        <View style={[styles.statusPill, feed ? styles.statusLive : styles.statusLoad]}>
          <Text style={[styles.statusText, feed ? styles.statusTextLive : styles.statusTextLoad]}>
            {feed ? 'LIVE DATA READY' : 'LOADING API...'}
          </Text>
        </View>
      </View>

      <View style={styles.headerBlock}>
        <Text style={styles.title}>Live Catalog</Text>
        <Text style={styles.subtitle}>
          {feed ? 'Fetched live inventory from /api/catalog' : 'Fetching live inventory from /api/catalog'}
        </Text>
      </View>

      {feed ? (
        <View style={styles.bannerLive}>
          <View style={styles.bannerTop}>
            <Text style={styles.bannerEyebrow}>FEATURED DROP · LIVE</Text>
            <View style={styles.rttPill}>
              <Text style={styles.rttText}>{feed.rttMs + 'ms API'}</Text>
            </View>
          </View>
          <Text style={styles.bannerTitle}>{feed.bannerTitle}</Text>
          <Text style={styles.bannerSub}>{feed.bannerSub}</Text>
        </View>
      ) : (
        <View style={styles.bannerSkel}>
          <View style={styles.skelBarSm} />
          <View style={styles.skelBarLg} />
          <View style={styles.skelBarMd} />
        </View>
      )}

      <View style={styles.list}>
        {feed
          ? feed.items.map((item) => (
              <View key={item.id} style={styles.card}>
                <View style={styles.cardLeft}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.cardSub}>{item.maker + ' · ' + item.stock}</Text>
                </View>
                <View style={[styles.pricePill, item.low ? styles.priceLow : styles.priceOk]}>
                  <Text style={[styles.priceText, item.low ? styles.priceTextLow : styles.priceTextOk]}>
                    {'$' + item.price}
                  </Text>
                </View>
              </View>
            ))
          : SKELETON_ROWS.map((idx) => (
              <View key={idx} style={styles.skelCard}>
                <View style={styles.skelLeft}>
                  <View style={styles.skelTitle} />
                  <View style={styles.skelSub} />
                </View>
                <View style={styles.skelPrice} />
              </View>
            ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff', paddingTop: 18, paddingBottom: 20, paddingHorizontal: 16, gap: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrowPill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: '#f1f5f9' },
  eyebrowText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  statusPill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999 },
  statusLive: { backgroundColor: '#dcfce7' },
  statusLoad: { backgroundColor: '#fef3c7' },
  statusText: { fontSize: 11, fontWeight: '700' },
  statusTextLive: { color: '#166534' },
  statusTextLoad: { color: '#92400e' },
  headerBlock: { gap: 2 },
  title: { fontSize: 24, fontWeight: '700', color: '#0f172a' },
  subtitle: { fontSize: 13, color: '#64748b' },
  bannerLive: { gap: 6, padding: 16, borderRadius: 14, backgroundColor: '#0f172a' },
  bannerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bannerEyebrow: { fontSize: 11, fontWeight: '700', color: '#34d399' },
  rttPill: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999, backgroundColor: '#065f46' },
  rttText: { fontSize: 10, fontWeight: '700', color: '#a7f3d0' },
  bannerTitle: { fontSize: 19, fontWeight: '700', color: '#ffffff' },
  bannerSub: { fontSize: 12, color: '#cbd5e1' },
  bannerSkel: { gap: 10, padding: 16, borderRadius: 14, backgroundColor: '#f1f5f9' },
  skelBarSm: { width: 120, height: 10, borderRadius: 5, backgroundColor: '#cbd5e1' },
  skelBarLg: { width: 210, height: 18, borderRadius: 6, backgroundColor: '#cbd5e1' },
  skelBarMd: { width: 250, height: 12, borderRadius: 5, backgroundColor: '#e2e8f0' },
  list: { gap: 9 },
  card: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
  },
  cardLeft: { gap: 3 },
  cardTitle: { fontSize: 15, fontWeight: '600', color: '#0f172a' },
  cardSub: { fontSize: 12, color: '#64748b' },
  pricePill: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 8 },
  priceOk: { backgroundColor: '#dcfce7' },
  priceLow: { backgroundColor: '#fef3c7' },
  priceText: { fontSize: 14, fontWeight: '700' },
  priceTextOk: { color: '#166534' },
  priceTextLow: { color: '#92400e' },
  skelCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
  },
  skelLeft: { gap: 7 },
  skelTitle: { width: 165, height: 13, borderRadius: 6, backgroundColor: '#e2e8f0' },
  skelSub: { width: 120, height: 10, borderRadius: 5, backgroundColor: '#f1f5f9' },
  skelPrice: { width: 48, height: 26, borderRadius: 8, backgroundColor: '#e2e8f0' },
});
`;
    } else {
      files[`large20fetch/${name}.tsx`] = `import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
// @ts-ignore untyped JS module
import { search${name} } from './${name}Data.js';
const DATA_${s} = search${name}('oak');
export function ${name}() {
  const [count, setCount] = useState(0);
  return (
    <View style={styles.screen}>
      <Text style={styles.title}>{'Catalog · ${name}'}</Text>
      <Text style={styles.sub}>{DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
      <Pressable style={styles.btn} onPress={() => setCount((c) => c + 1)}>
        <Text style={styles.btnText}>{'Count: ' + count}</Text>
      </Pressable>
      <View style={styles.list}>
        {DATA_${s}.sample.map((item: any) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={styles.cardSub}>{item.maker + ' · $' + item.price}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff', padding: 16, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  sub: { fontSize: 13, color: '#64748b' },
  btn: { padding: 12, borderRadius: 10, backgroundColor: '#0f172a', alignItems: 'center' },
  btnText: { fontSize: 15, fontWeight: '600', color: '#ffffff' },
  list: { gap: 8 },
  card: { padding: 10, borderRadius: 10, backgroundColor: '#f8fafc', gap: 2 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
  cardSub: { fontSize: 12, color: '#64748b' },
});
`;
    }

    imports.push(`import { ${name} } from './large20fetch/${name}';`);
    entries.push(name);
  }

  files['App.tsx'] = `import React, { useState } from 'react';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
${imports.join('\n')}
const SCREENS = [${entries.join(', ')}];
export default function App() {
  const [active] = useState(0);
  const Active = SCREENS[active] ?? SCREENS[0];
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <Active />
    </SafeAreaProvider>
  );
}
`;

  writeFiles(outDir, files);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (flag: string) => {
    const idx = process.argv.indexOf(flag);
    return idx > 0 ? process.argv[idx + 1] : undefined;
  };
  const bakeOut = arg('--bake');
  const rnOut = arg('--rn');
  const apiUrl = arg('--api') ?? DEFAULT_API_URL;
  const screenCount = Number(arg('--screens') ?? DEFAULT_SCREEN_COUNT);
  const itemsPerScreen = Number(arg('--items') ?? DEFAULT_ITEMS_PER_SCREEN);
  if (!bakeOut && !rnOut) {
    console.error('Usage: node benchmarks/apps/large20-fetch/generate.ts [--bake <dir>] [--rn <dir>] [--api <url>]');
    process.exit(1);
  }
  if (bakeOut) generateLarge20FetchBakeReact(resolve(bakeOut), { screenCount, itemsPerScreen, apiUrl });
  if (rnOut) generateLarge20FetchReactNative(resolve(rnOut), { screenCount, itemsPerScreen, apiUrl });
  console.log(`Generated ${screenCount}-screen fetch benchmark (${screenCount * itemsPerScreen} SKUs, api=${apiUrl}).`);
}
