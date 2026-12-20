import { useState, useEffect } from 'octane';
import { Pressable, Text, View, List } from '@bake-native/octane';
import { makeCoins, tick, formatPrice, formatChange, chart } from './data.js';

// One source for web, macOS and iOS. Markets: 5,000 coins in a List, 40 of them ticking
// every 100 ms (price chips flash, charts scroll, rings pulse); Motion: gradients and native
// transitions and keyframes. Every animation runs in Core Animation on native (no JS frames).
const COINS = makeCoins(5000);
const HOLDINGS = [0, 7, 42, 99, 314];
let K = 0;

function Row(props) @{
  const c = props.coin;
  const { pts, last } = chart(c.series);
  const color = c.change >= 0 ? '#22c55e' : '#f43f5e';
  const flashing = c.tick === props.k && props.k > 0;
  <View class="row">
    <View class="icon" style={{ backgroundColor: c.color }}>
      <Text class="letter">{c.ticker[0] as string}</Text>
    </View>
    <View class="names">
      <Text class="name">{c.name as string}</Text>
      <Text class="ticker">{c.ticker as string}</Text>
    </View>
    <View class="chart">
      <svg class="line" width="96" height="32" viewBox="0 0 96 32" fill="none">
        <polyline points={pts} stroke={color} stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
      </svg>
      <View class="ring" style={{ left: last[0] - 9 + 'px', top: last[1] - 9 + 'px', backgroundColor: color }}></View>
      <View class="dot" style={{ left: last[0] - 3 + 'px', top: last[1] - 3 + 'px', backgroundColor: color }}></View>
    </View>
    <View class="prices">
      <Text class={flashing ? (c.up ? 'price chip up' : 'price chip down') : 'price chip'}>{formatPrice(c.price)}</Text>
      <Text class={c.change >= 0 ? 'pill gain' : 'pill loss'}>{formatChange(c.change)}</Text>
    </View>
  </View>
}

// The segment indicator's class per filter: whole literal strings, not built from the value.
const SEG_THUMB = { all: 'seg-thumb seg-all', up: 'seg-thumb seg-up', down: 'seg-thumb seg-down' };

function Markets(props) @{
  const [filter, setFilter] = useState('all');
  const items = filter === 'all' ? COINS : COINS.filter((c) => (filter === 'up' ? c.change >= 0 : c.change < 0));
  let total = 0;
  for (const i of HOLDINGS) total += COINS[i].price * (i + 1) / 10;
  const hero = chart(COINS[HOLDINGS[0]].series, 280, 56);
  <>
    <View class="hero">
      <Text class="hero-label">Portfolio</Text>
      <Text class="hero-value">{formatPrice(total)}</Text>
      <Text class="hero-sub">{(props.live ? 'Live · ' : 'Paused · ') + props.k + ' ticks'}</Text>
      <svg class="hero-chart" width="280" height="56" viewBox="0 0 280 56" fill="none">
        <polyline points={hero.pts} stroke="rgba(255,255,255,0.9)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      </svg>
    </View>
    <View class="seg">
      <View class={SEG_THUMB[filter]}></View>
      <Pressable class={filter === 'all' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('all')}>All</Pressable>
      <Pressable class={filter === 'up' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('up')}>Gainers</Pressable>
      <Pressable class={filter === 'down' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('down')}>Losers</Pressable>
    </View>
    <Text class="count">{items.length + ' coins'}</Text>
    <List data={items} itemHeight={64} renderItem={({ item: c }) => <Row coin={c} k={props.k} />} />
  </>
}

// Each card carries its two class strings whole (resting, picked), so no class is built at render.
const CARDS = [
  { id: 'a', title: 'Aurora', sub: 'linear-gradient(135deg)', cls: 'card card-a', picked: 'card card-a picked' },
  { id: 'b', title: 'Ember', sub: 'to bottom right', cls: 'card card-b', picked: 'card card-b picked' },
  { id: 'c', title: 'Lagoon', sub: '3 stops', cls: 'card card-c', picked: 'card card-c picked' },
  { id: 'd', title: 'Orchid', sub: '45deg, two stops', cls: 'card card-d', picked: 'card card-d picked' },
];

function Motion() @{
  const [picked, setPicked] = useState('');
  <>
    <View class="cards">
      @for (const card of CARDS; key card.id) {
        <Pressable class={picked === card.id ? card.picked : card.cls} onPress={() => setPicked(picked === card.id ? '' : card.id)}>
          <Text class="card-title">{card.title as string}</Text>
          <Text class="card-sub">{card.sub as string}</Text>
        </Pressable>
      }
    </View>
    <View class="stage">
      <View class="orb"></View>
      <View class="spinner"></View>
      <View class="bars">
        <View class="bar b1"></View>
        <View class="bar b2"></View>
        <View class="bar b3"></View>
        <View class="bar b4"></View>
        <View class="bar b5"></View>
      </View>
    </View>
  </>
}

export function App() @{
  const [tab, setTab] = useState('markets');
  const [live, setLive] = useState(true);
  const [k, setK] = useState(0);

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => {
      K += 1;
      tick(COINS, K);
      setK(K);
    }, 100);
    return () => clearInterval(id);
  }, [live]);

  <>
    <View accessibilityRole="main" class="app">
      <View class="top">
        <Text class="brand">BakeNative</Text>
        <View class="tabs">
          <View class={tab === 'motion' ? 'tab-thumb tab-motion' : 'tab-thumb'}></View>
          <Pressable class="tab" accessibilityRole="button" onPress={() => setTab('markets')}>Markets</Pressable>
          <Pressable class="tab" accessibilityRole="button" onPress={() => setTab('motion')}>Motion</Pressable>
        </View>
        <Pressable class={live ? 'live' : 'live live-off'} accessibilityRole="button" accessibilityLabel="Live" onPress={() => setLive(!live)}>
          <View class="live-dot"></View>
        </Pressable>
      </View>
      @if (tab === 'markets') {
        <Markets k={k} live={live} />
      } @else {
        <Motion />
      }
    </View>
  </>
}
