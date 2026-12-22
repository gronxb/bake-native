import { View } from '@bake-native/react';
import { useState } from 'react';
import { Header } from '@bake-native/react/ui';
import { Shop } from './Shop';
import { Browse } from './Browse';
import { Orders } from './Orders';
import { TabBar, type Tab } from './Tabs';
import { ProductSheet, BagSheet } from './Sheets';
import { bag$, refresh$, refreshNow, trackOrder, useSig, type Product } from './store';
import '../../src/styles.css';

// The React version of examples/norrow (src/App.tsrx), a small shop, on the same data, photos and
// stylesheet: the module signals are a
// small external store (store.ts). The first screen (DEFAULT_TAB) is baked at build time and
// drawn before JavaScript starts; JavaScript then adopts it without creating a view. Keep it a
// constant.
const DEFAULT_TAB = 'shop';
const WEB = import.meta.env.BAKE_TARGET === 'web';
let loadTimer: ReturnType<typeof setTimeout> | undefined;
/** Tabs already loaded this session: their skeleton shows on the first visit only. */
const visited = new Set([DEFAULT_TAB]);
let orderNo = 4821;

const TABS: Tab[] = [
  { id: 'shop', label: 'Shop', title: 'Norrow', systemImage: 'house' },
  { id: 'browse', label: 'Browse', title: 'Browse', systemImage: 'magnifyingglass' },
  { id: 'orders', label: 'Orders', title: 'Orders', systemImage: 'shippingbox' },
];

export default function App() {
  const [tab, setTab] = useState(DEFAULT_TAB);
  const [filter, setFilter] = useState('all');
  const [product, setProduct] = useState<Product | null>(null);
  const [bagOpen, setBagOpen] = useState(false);
  // A tab opened by a tap loads for a moment, as a screen fed by a server would: its skeleton
  // shows first. The first screen never waits (it is the baked snapshot).
  const [loading, setLoading] = useState(false);
  const count = useSig(bag$).reduce((n, i) => n + i.qty, 0);
  const current = TABS.find((t) => t.id === tab)!;

  const open = (id: string) => {
    if (id === tab) return;
    setTab(id);
    clearTimeout(loadTimer);
    if (id === 'orders' || visited.has(id)) {
      setLoading(false);
      return;
    }
    visited.add(id);
    setLoading(true);
    loadTimer = setTimeout(() => setLoading(false), 800);
  };
  const browse = (f: string) => {
    setFilter(f);
    open('browse');
  };
  const placed = () => {
    setBagOpen(false);
    orderNo += 1;
    open('orders');
    trackOrder(String(orderNo));
  };

  // The header's buttons: SF Symbol names on native, titles on the web's stand-in header (and
  // where a platform has no glyph for the name).
  // Refresh only where it shows something (Shop's "Updated…" line), disabled while it runs.
  const refreshing = useSig(refresh$) === 'loading';
  const refresh = WEB
    ? { id: 'refresh', title: refreshing ? 'Refreshing…' : 'Refresh', disabled: refreshing }
    : { id: 'refresh', title: 'Refresh', systemImage: 'arrow.clockwise', disabled: refreshing };
  const bagItem = WEB
    ? { id: 'bag', title: count > 0 ? 'Bag (' + count + ')' : 'Bag' }
    : { id: 'bag', title: 'Bag', systemImage: 'bag', badge: count > 0 ? count : undefined };
  const items = tab === 'shop' ? [refresh, bagItem] : [bagItem];

  return (
    <>
      <Header
        title={current.title}
        largeTitle
        tintColor={WEB ? 'var(--text)' : undefined}
        titleColor={WEB ? 'var(--text)' : undefined}
        backgroundColor={WEB ? 'var(--bg)' : undefined}
        shadowVisible={false}
        rightItems={items}
        onItemPress={(id) => (id === 'bag' ? setBagOpen(true) : refreshNow())}
      />
      <View accessibilityRole="main" className="app">
        <TabBar tabs={TABS} selected={tab} onSelect={open} />
        {tab === 'browse' ? (
          <Browse filter={filter} loading={loading} onOpen={setProduct} />
        ) : tab === 'orders' ? (
          <Orders onOpen={setProduct} onShop={() => open('shop')} />
        ) : (
          <Shop loading={loading} onOpen={setProduct} onBrowse={browse} />
        )}
      </View>
      <ProductSheet open={product !== null} product={product} onClose={() => setProduct(null)} />
      <BagSheet
        open={bagOpen}
        onClose={() => setBagOpen(false)}
        onBrowse={() => {
          setBagOpen(false);
          browse('all');
        }}
        onPlaced={placed}
      />
    </>
  );
}
