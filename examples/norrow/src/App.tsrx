import { View } from '@bake-native/octane';
// Load the signals runtime before any component module: without this first import, a component
// that reads a module signal from another file (track$.get() in Orders) did not render again when
// the signal changed on the web (octane 0.25.0; see the README).
import 'octane/signals';
import { useState } from 'octane';
import { Header } from '@bake-native/octane/ui';
import { Shop } from './Shop.tsrx';
import { Browse } from './Browse.tsrx';
import { Orders } from './Orders.tsrx';
import { TabBar } from './Tabs.tsrx';
import { ProductSheet, BagSheet } from './Sheets.tsrx';
import { bag$, refresh$, refreshNow, trackOrder } from './store.tsrx';

// Norrow, a small shop: one .tsrx source on web, iOS, macOS, Android and Windows.
// The first screen (DEFAULT_TAB) is baked at build time and drawn before JavaScript starts;
// JavaScript then adopts it without creating a view. Keep it a constant.
const DEFAULT_TAB = 'shop';
const WEB = import.meta.env.BAKE_TARGET === 'web';
let loadTimer = 0;
/** Tabs already loaded this session: their skeleton shows on the first visit only. */
const visited = new Set([DEFAULT_TAB]);
let orderNo = 4821;

const TABS = [
  { id: 'shop', label: 'Shop', title: 'Norrow', systemImage: 'house' },
  { id: 'browse', label: 'Browse', title: 'Browse', systemImage: 'magnifyingglass' },
  { id: 'orders', label: 'Orders', title: 'Orders', systemImage: 'shippingbox' },
];

export function App() @{
  const [tab, setTab] = useState(DEFAULT_TAB);
  const [filter, setFilter] = useState('all');
  const [product, setProduct] = useState(null);
  const [bagOpen, setBagOpen] = useState(false);
  // A tab opened by a tap loads for a moment, as a screen fed by a server would: its skeleton
  // shows first. The first screen never waits (it is the baked snapshot).
  const [loading, setLoading] = useState(false);
  const count = bag$.get().reduce((n, i) => n + i.qty, 0);
  const current = TABS.find((t) => t.id === tab);

  const open = (id) => {
    if (id === tab) return;
    setTab(id);
    clearTimeout(loadTimer);
    if (id === 'orders' || visited.has(id)) { setLoading(false); return; }
    visited.add(id);
    setLoading(true);
    loadTimer = setTimeout(() => setLoading(false), 800);
  };
  const browse = (f) => { setFilter(f); open('browse'); };
  const placed = () => {
    setBagOpen(false);
    orderNo += 1;
    open('orders');
    trackOrder(String(orderNo));
  };

  // The header's buttons: SF Symbol names on native, titles on the web's stand-in header (and
  // where a platform has no glyph for the name).
  // Refresh only where it shows something (Shop's "Updated…" line), disabled while it runs.
  const refreshing = refresh$.get() === 'loading';
  const refresh = WEB ? { id: 'refresh', title: refreshing ? 'Refreshing…' : 'Refresh', disabled: refreshing }
    : { id: 'refresh', title: 'Refresh', systemImage: 'arrow.clockwise', disabled: refreshing };
  const bagItem = WEB ? { id: 'bag', title: count > 0 ? 'Bag (' + count + ')' : 'Bag' }
    : { id: 'bag', title: 'Bag', systemImage: 'bag', badge: count > 0 ? count : undefined };
  const items = tab === 'shop' ? [refresh, bagItem] : [bagItem];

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
    <View accessibilityRole="main" class="app">
      <TabBar tabs={TABS} selected={tab} onSelect={open} />
      @switch (tab) {
        @case 'browse': {
          <Browse filter={filter} loading={loading} onOpen={setProduct} />
        }
        @case 'orders': {
          <Orders onOpen={setProduct} onShop={() => open('shop')} />
        }
        @default: {
          <Shop loading={loading} onOpen={setProduct} onBrowse={browse} />
        }
      }
    </View>
    <ProductSheet open={product !== null} product={product} onClose={() => setProduct(null)} />
    <BagSheet open={bagOpen} onClose={() => setBagOpen(false)} onBrowse={() => { setBagOpen(false); browse('all'); }} onPlaced={placed} />
  </>
}
