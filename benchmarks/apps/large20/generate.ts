import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function makeHeavyCatalogSource(count: number, seedOffset: number, exportName: string): string {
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
  for (let i = 0; i < 600; i++) {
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

export function generateLarge20BakeOctane(outDir: string, screenCount = 20): void {
  const files: Record<string, string> = {
    'package.json': JSON.stringify(
      {
        name: 'bench-large20-octane',
        type: 'module',
        dependencies: { '@bake-native/octane': 'workspace:*', octane: '*', '@bake-native/octane-router': '*', '@bake-native/screens': '*' },
      },
      null,
      2,
    ),
    // The per-screen QRL arm: the first press runs before app-main is evaluated.
    'bake.config.ts': "export default { targets: ['ios', 'android'], resumable: 'interaction' };\n",
  };
  const imports: string[] = [];
  const routes: string[] = [];
  for (let s = 0; s < screenCount; s++) {
    const name = `Screen${String(s).padStart(2, '0')}`;
    const heavy = makeHeavyCatalogSource(1200, s * 13 + 1, `search${name}`);
    files[`src/screens/${name}.tsrx`] = `import { useState } from 'octane';
import { Pressable, Text, View } from '@bake-native/octane';
${heavy}
const DATA_${s} = search${name}('oak');
export function ${name}() @{
  const [count, setCount] = useState(0);
  <View style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px', backgroundColor: '#ffffff' }}>
    <Text style={{ fontSize: '22px', fontWeight: '700', color: '#111827' }}>Catalog 20</Text>
    <Text style={{ fontSize: '13px', color: '#6b7280' }}>{'${name} · ' + DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
    <Text style={{ fontSize: '18px', fontWeight: '600', color: '#111827' }}>{'Count: ' + count}</Text>
    <Pressable
      style={{ padding: '12px 16px', borderRadius: '10px', backgroundColor: '#111827' }}
      onPress={() => setCount(count + 1)}
    ><Text style={{ color: '#ffffff', fontSize: '15px', fontWeight: '600' }}>Increment</Text></Pressable>
    <View style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      @for (const item of DATA_${s}.sample; key item.id) {
        <View style={{ padding: '10px 12px', borderRadius: '10px', backgroundColor: '#f3f4f6' }}>
          <Text style={{ fontSize: '14px', fontWeight: '600', color: '#111827' }}>{item.title}</Text>
          <Text style={{ fontSize: '12px', color: '#6b7280' }}>{item.maker + ' · $' + item.price}</Text>
        </View>
      }
    </View>
  </View>
}
`;
    imports.push(`import { ${name} } from './screens/${name}.tsrx';`);
    routes.push(`  route('/screen-${s}', { component: ${name}${s === 0 ? ', default: true' : ''} }),`);
  }
  files['src/App.tsrx'] = `import { createRouter, route, RouterProvider } from '@bake-native/octane-router';
${imports.join('\n')}
const appRouter = createRouter([
${routes.join('\n')}
]);
export function App() @{ <RouterProvider router={appRouter} /> }
`;
  writeFiles(outDir, files);
  symlinkSync(join(REPO, 'node_modules'), join(outDir, 'node_modules'), 'junction');
}

export function generateLarge20BakeReact(outDir: string, screenCount = 20): void {
  const files: Record<string, string> = {
    'package.json': JSON.stringify(
      {
        name: 'bench-large20-react',
        type: 'module',
        dependencies: { '@bake-native/react': 'workspace:*', react: '*', '@bake-native/react-router': '*', '@bake-native/screens': '*' },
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
    const heavy = makeHeavyCatalogSource(1200, s * 13 + 1, `search${name}`);
    files[`src/screens/${name}.tsx`] = `import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
${heavy}
const DATA_${s} = search${name}('oak');
export default function ${name}() {
  const [count, setCount] = useState(0);
  return (
    <View style={{ flexDirection: 'column', gap: 12, padding: 16, backgroundColor: '#ffffff' }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: '#111827' }}>Catalog 20</Text>
      <Text style={{ fontSize: 13, color: '#6b7280' }}>{'${name} · ' + DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
      <Text style={{ fontSize: 18, fontWeight: '600', color: '#111827' }}>{'Count: ' + count}</Text>
      <Pressable
        style={{ padding: 12, borderRadius: 10, backgroundColor: '#111827' }}
        onPress={() => setCount((c) => c + 1)}
      >
        <Text style={{ fontSize: 15, fontWeight: '600', color: '#ffffff' }}>Increment</Text>
      </Pressable>
      <View style={{ flexDirection: 'column', gap: 8 }}>
        {DATA_${s}.sample.map((item: any) => (
          <View key={item.id} style={{ padding: 10, borderRadius: 10, backgroundColor: '#f3f4f6' }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: '#111827' }}>{item.title}</Text>
            <Text style={{ fontSize: 12, color: '#6b7280' }}>{item.maker + ' · $' + item.price}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
`;
    imports.push(`import ${name} from './screens/${name}';`);
    routes.push(`  route('/screen-${s}', { component: ${name}${s === 0 ? ', default: true' : ''} }),`);
  }
  files['src/App.tsx'] = `import { createRouter, route, RouterProvider } from '@bake-native/react-router';
${imports.join('\n')}
const appRouter = createRouter([
${routes.join('\n')}
]);
export default function App() { return <RouterProvider router={appRouter} />; }
`;
  writeFiles(outDir, files);
  symlinkSync(join(REPO, 'node_modules'), join(outDir, 'node_modules'), 'junction');
}

export function generateLarge20Nitro(nitroSrcDir: string, screenCount = 20): void {
  const screensDir = join(nitroSrcDir, 'large20');
  rmSync(screensDir, { recursive: true, force: true });
  mkdirSync(screensDir, { recursive: true });
  const imports: string[] = [];
  const entries: string[] = [];
  for (let s = 0; s < screenCount; s++) {
    const name = `Screen${String(s).padStart(2, '0')}`;
    const heavy = makeHeavyCatalogSource(1200, s * 13 + 1, `search${name}`);
    writeFileSync(join(screensDir, `${name}Data.js`), heavy, 'utf8');
    writeFileSync(
      join(screensDir, `${name}.tsx`),
      `import { useMemo, useState } from 'react';
import { TapGestureRecognizer, Text, useSafeAreaInsets, View } from 'nitro-ui-renderer';
// @ts-ignore untyped JS module
import { search${name} } from './${name}Data.js';
const DATA_${s} = search${name}('oak');
export function ${name}() {
  const insets = useSafeAreaInsets();
  const [count, setCount] = useState(0);
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = () => setCount((c) => c + 1);
    return [tap];
  }, []);
  return (
    <View layout={{ flex: 1, paddingTop: insets.top + 16, paddingHorizontal: 16, gap: 12 }} style={{ background: '#ffffff' }}>
      <Text fontSize={22} fontWeight="bold" color="#111827">Catalog 20</Text>
      <Text fontSize={13} color="#6b7280">{'${name} · ' + DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
      <Text fontSize={18} fontWeight="semibold" color="#111827">{'Count: ' + count}</Text>
      <View
        layout={{ paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' }}
        style={{ background: '#111827', cornerRadius: 10 }}
        gestureRecognizers={gestures}
      >
        <Text fontSize={15} fontWeight="semibold" color="#ffffff">Increment</Text>
      </View>
      <View layout={{ gap: 8 }}>
        {DATA_${s}.sample.map((item: any) => (
          <View key={item.id} layout={{ padding: 10, gap: 2 }} style={{ background: '#f3f4f6', cornerRadius: 10 }}>
            <Text fontSize={14} fontWeight="semibold" color="#111827">{item.title}</Text>
            <Text fontSize={12} color="#6b7280">{item.maker + ' · $' + item.price}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
`,
      'utf8',
    );
    imports.push(`import { ${name} } from './large20/${name}';`);
    entries.push(name);
  }
  writeFileSync(
    join(nitroSrcDir, 'App.tsx'),
    `import { useState } from 'react';
${imports.join('\n')}
const SCREENS = [${entries.join(', ')}];
export function App() {
  const [active] = useState(0);
  const Active = SCREENS[active] ?? SCREENS[0];
  return <Active />;
}
export default App;
`,
    'utf8',
  );
}

export function generateLarge20ReactNative(rnWorkDir: string, screenCount = 20): void {
  const screensDir = join(rnWorkDir, 'large20');
  rmSync(screensDir, { recursive: true, force: true });
  mkdirSync(screensDir, { recursive: true });
  const imports: string[] = [];
  const entries: string[] = [];
  for (let s = 0; s < screenCount; s++) {
    const name = `Screen${String(s).padStart(2, '0')}`;
    const heavy = makeHeavyCatalogSource(1200, s * 13 + 1, `search${name}`);
    writeFileSync(join(screensDir, `${name}Data.js`), heavy, 'utf8');
    writeFileSync(
      join(screensDir, `${name}.tsx`),
      `import React, { useState } from 'react';
import { Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
// @ts-ignore untyped JS module
import { search${name} } from './${name}Data.js';
const DATA_${s} = search${name}('oak');
export function ${name}() {
  const [count, setCount] = useState(0);
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />
      <Text style={styles.title}>Catalog 20</Text>
      <Text style={styles.sub}>{'${name} · ' + DATA_${s}.total + ' indexed items · ${screenCount} screens'}</Text>
      <Text style={styles.count}>{'Count: ' + count}</Text>
      <Pressable
        style={styles.btn}
        accessible
        accessibilityRole="button"
        accessibilityLabel="Increment"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'activate') setCount((c) => c + 1);
        }}
        onPress={() => setCount((c) => c + 1)}
      >
        <Text style={styles.btnText}>Increment</Text>
      </Pressable>
      <View style={styles.list}>
        {DATA_${s}.sample.map((item: any) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={styles.cardSub}>{item.maker + ' · $' + item.price}</Text>
          </View>
        ))}
      </View>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff', padding: 16, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: '#111827' },
  sub: { fontSize: 13, color: '#6b7280' },
  count: { fontSize: 18, fontWeight: '600', color: '#111827' },
  btn: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, backgroundColor: '#111827', alignItems: 'center' },
  btnText: { fontSize: 15, fontWeight: '600', color: '#ffffff' },
  list: { gap: 8 },
  card: { padding: 10, borderRadius: 10, backgroundColor: '#f3f4f6', gap: 2 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#111827' },
  cardSub: { fontSize: 12, color: '#6b7280' },
});
`,
      'utf8',
    );
    imports.push(`import { ${name} } from './large20/${name}';`);
    entries.push(name);
  }
  writeFileSync(
    join(rnWorkDir, 'App.tsx'),
    `import React, { useState } from 'react';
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
`,
    'utf8',
  );
}
