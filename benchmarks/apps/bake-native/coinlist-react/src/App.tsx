import { createElement, memo, useCallback, useEffect, useSyncExternalStore } from 'react';
import { List, StyleSheet, Text, View } from '@bake-native/react';
import { COINS, QUOTES, formatChange, formatPrice } from '../../coinlist-shared/quotes.js';
import './styles.css';

type Coin = (typeof COINS)[number];

// VITE_BAKE_COIN_ROW=clip: each row has a see-through border and cuts its children.
const CLIP_ROW = import.meta.env.VITE_BAKE_COIN_ROW === 'clip';

const styles = StyleSheet.create({
  root: { backgroundColor: '#ffffff' },
  list: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 64,
    paddingLeft: 16,
    paddingRight: 16,
    gap: 12,
    backgroundColor: '#ffffff',
  },
  clipRow: { borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(0, 0, 0, 0.1)', overflow: 'hidden' },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
    width: 32,
    height: 20,
    textAlign: 'center',
  },
  names: { flex: 1, minWidth: 0 },
  nameText: { color: '#000000', fontSize: 16, fontWeight: '600', width: '100%', height: 20 },
  tickerText: { color: '#8e8e93', fontSize: 13, marginTop: 2, width: '100%', height: 16 },
  spark: { width: 96, height: 32, flexShrink: 0 },
  right: {
    width: 104,
    flexShrink: 0,
    alignItems: 'flex-end',
    gap: 4,
  },
  priceUp: {
    color: '#16a34a',
    fontSize: 16,
    fontWeight: '600',
    width: 104,
    height: 20,
    textAlign: 'right',
  },
  priceDown: {
    color: '#dc2626',
    fontSize: 16,
    fontWeight: '600',
    width: 104,
    height: 20,
    textAlign: 'right',
  },
  priceFlat: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '600',
    width: 104,
    height: 20,
    textAlign: 'right',
  },
  badgeUp: {
    color: '#ffffff',
    backgroundColor: '#16a34a',
    fontSize: 12,
    fontWeight: '600',
    width: 68,
    height: 18,
    borderRadius: 4,
    textAlign: 'center',
  },
  badgeDown: {
    color: '#ffffff',
    backgroundColor: '#dc2626',
    fontSize: 12,
    fontWeight: '600',
    width: 68,
    height: 18,
    borderRadius: 4,
    textAlign: 'center',
  },
  divider: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 0.5,
    backgroundColor: '#e5e5ea',
  },
});

const ROW_STYLE = CLIP_ROW ? [styles.row, styles.clipRow] : styles.row;

const CoinLeft = memo(function CoinLeft({
  color,
  letter,
  name,
  ticker,
}: {
  color: string;
  letter: string;
  name: string;
  ticker: string;
}) {
  return (
    <>
      <View style={[styles.avatar, { backgroundColor: color }]}>
        <Text style={styles.avatarText}>{letter}</Text>
      </View>
      <View style={styles.names}>
        <Text style={styles.nameText}>{name}</Text>
        <Text style={styles.tickerText}>{ticker}</Text>
      </View>
    </>
  );
});

const CoinLive = memo(function CoinLive({ id }: { id: string }) {
  const subscribe = useCallback((listener: () => void) => QUOTES.subscribe(id, listener), [id]);
  const getSnapshot = useCallback(() => QUOTES.version(id), [id]);
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const coin = QUOTES.get(id)!;
  const up = coin.change24h >= 0;
  const lineColor = up ? '#16a34a' : '#dc2626';
  const priceStyle = coin.flash > 0 ? styles.priceUp : coin.flash < 0 ? styles.priceDown : styles.priceFlat;

  return (
    <>
      {createElement('bake-chart', { style: styles.spark, points: coin.points, lineColor })}
      <View style={styles.right}>
        <Text style={priceStyle}>{formatPrice(coin.price)}</Text>
        <Text style={up ? styles.badgeUp : styles.badgeDown}>{formatChange(coin.change24h)}</Text>
      </View>
    </>
  );
});

const CoinRow = memo(function CoinRow({ id }: { id: string }) {
  const coin = QUOTES.get(id)!;
  return (
    <View style={ROW_STYLE}>
      <CoinLeft color={coin.color} letter={coin.ticker[0]} name={coin.name} ticker={coin.ticker} />
      <CoinLive id={id} />
      <View style={styles.divider} />
    </View>
  );
});

const keyOf = (c: Coin) => c.id;
const renderCoin = ({ item }: { item: Coin }) => <CoinRow id={item.id} />;

export default function App() {
  useEffect(() => QUOTES.start(), []);
  return (
    <View className="coinlist-root" style={styles.root}>
      <List
        style={styles.list}
        data={COINS}
        itemHeight={64}
        initialCount={24}
        recycleItems={true}
        keyExtractor={keyOf}
        renderItem={renderCoin}
      />
    </View>
  );
}
