import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View, List } from '@bake-native/react';
import { makeCoins, tick, formatPrice, formatChange, chart } from '../../src/data.js';
import '../../src/styles.css';

// The React version of examples/showcase (src/App.tsrx), on the same data and stylesheet.
// Markets: 5,000 coins in a List, 40 of them ticking every 100 ms (price chips flash, charts
// scroll, rings pulse); Motion: gradients and native transitions and keyframes. Every animation
// runs in Core Animation on native (no JS frames).
type Coin = {
  id: number;
  name: string;
  ticker: string;
  price: number;
  change: number;
  series: number[];
  color: string;
  tick: number;
  up: boolean;
};
const COINS: Coin[] = makeCoins(5000);
const HOLDINGS = [0, 7, 42, 99, 314];
let K = 0;

function Row({ coin: c, k }: { coin: Coin; k: number }) {
  const { pts, last } = chart(c.series);
  const color = c.change >= 0 ? '#22c55e' : '#f43f5e';
  const flashing = c.tick === k && k > 0;
  return (
    <View className="row">
      <View className="icon" style={{ backgroundColor: c.color }}>
        <Text className="letter">{c.ticker[0]}</Text>
      </View>
      <View className="names">
        <Text className="name">{c.name}</Text>
        <Text className="ticker">{c.ticker}</Text>
      </View>
      <View className="chart">
        <svg className="line" width="96" height="32" viewBox="0 0 96 32" fill="none">
          <polyline points={pts} stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <View className="ring" style={{ left: last[0] - 9, top: last[1] - 9, backgroundColor: color }}></View>
        <View className="dot" style={{ left: last[0] - 3, top: last[1] - 3, backgroundColor: color }}></View>
      </View>
      <View className="prices">
        <Text className={flashing ? (c.up ? 'price chip up' : 'price chip down') : 'price chip'}>
          {formatPrice(c.price)}
        </Text>
        <Text className={c.change >= 0 ? 'pill gain' : 'pill loss'}>{formatChange(c.change)}</Text>
      </View>
    </View>
  );
}

// The segment indicator's class per filter: whole literal strings, not built from the value.
const SEG_THUMB = { all: 'seg-thumb seg-all', up: 'seg-thumb seg-up', down: 'seg-thumb seg-down' };
const keyOf = (c: Coin) => String(c.id);

function Markets({ k, live }: { k: number; live: boolean }) {
  const [filter, setFilter] = useState<keyof typeof SEG_THUMB>('all');
  const items = filter === 'all' ? COINS : COINS.filter((c) => (filter === 'up' ? c.change >= 0 : c.change < 0));
  let total = 0;
  for (const i of HOLDINGS) total += (COINS[i].price * (i + 1)) / 10;
  const hero = chart(COINS[HOLDINGS[0]].series, 280, 56);
  // A new renderItem each tick: the List renders its rows again, as the Octane list does.
  const renderItem = useCallback(({ item }: { item: Coin }) => <Row coin={item} k={k} />, [k]);
  return (
    <>
      <View className="hero">
        <Text className="hero-label">Portfolio</Text>
        <Text className="hero-value">{formatPrice(total)}</Text>
        <Text className="hero-sub">{(live ? 'Live · ' : 'Paused · ') + k + ' ticks'}</Text>
        <svg className="hero-chart" width="280" height="56" viewBox="0 0 280 56" fill="none">
          <polyline
            points={hero.pts}
            stroke="rgba(255,255,255,0.9)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </View>
      <View className="seg">
        <View className={SEG_THUMB[filter]}></View>
        <Pressable className={filter === 'all' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('all')}>
          All
        </Pressable>
        <Pressable className={filter === 'up' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('up')}>
          Gainers
        </Pressable>
        <Pressable className={filter === 'down' ? 'seg-b on' : 'seg-b'} onPress={() => setFilter('down')}>
          Losers
        </Pressable>
      </View>
      <Text className="count">{items.length + ' coins'}</Text>
      <List data={items} itemHeight={64} keyExtractor={keyOf} renderItem={renderItem} />
    </>
  );
}

// Each card carries its two class strings whole (resting, picked), so no class is built at render.
const CARDS = [
  { id: 'a', title: 'Aurora', sub: 'linear-gradient(135deg)', cls: 'card card-a', picked: 'card card-a picked' },
  { id: 'b', title: 'Ember', sub: 'to bottom right', cls: 'card card-b', picked: 'card card-b picked' },
  { id: 'c', title: 'Lagoon', sub: '3 stops', cls: 'card card-c', picked: 'card card-c picked' },
  { id: 'd', title: 'Orchid', sub: '45deg, two stops', cls: 'card card-d', picked: 'card card-d picked' },
];

function Motion() {
  const [picked, setPicked] = useState('');
  return (
    <>
      <View className="cards">
        {CARDS.map((card) => (
          <Pressable
            className={picked === card.id ? card.picked : card.cls}
            key={card.id}
            onPress={() => setPicked(picked === card.id ? '' : card.id)}
          >
            <Text className="card-title">{card.title}</Text>
            <Text className="card-sub">{card.sub}</Text>
          </Pressable>
        ))}
      </View>
      <View className="stage">
        <View className="orb"></View>
        <View className="spinner"></View>
        <View className="bars">
          <View className="bar b1"></View>
          <View className="bar b2"></View>
          <View className="bar b3"></View>
          <View className="bar b4"></View>
          <View className="bar b5"></View>
        </View>
      </View>
    </>
  );
}

export default function App() {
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

  return (
    <View accessibilityRole="main" className="app">
      <View className="top">
        <Text className="brand">BakeNative</Text>
        <View className="tabs">
          <View className={tab === 'motion' ? 'tab-thumb tab-motion' : 'tab-thumb'}></View>
          <Pressable className="tab" accessibilityRole="button" onPress={() => setTab('markets')}>
            Markets
          </Pressable>
          <Pressable className="tab" accessibilityRole="button" onPress={() => setTab('motion')}>
            Motion
          </Pressable>
        </View>
        <Pressable
          className={live ? 'live' : 'live live-off'}
          accessibilityRole="button"
          accessibilityLabel="Live"
          onPress={() => setLive(!live)}
        >
          <View className="live-dot"></View>
        </Pressable>
      </View>
      {tab === 'markets' ? <Markets k={k} live={live} /> : <Motion />}
    </View>
  );
}
