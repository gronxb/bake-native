import { useCallback, useState } from 'react';
import { Pressable, Text, TextInput, View, List } from '@bake-native/react';
import { CATEGORIES, PRODUCTS, groupN, money } from '../../src/data.js';
import { refresh$, refreshNow, useSig, type Product } from './store';
import { Photo } from './Photo';
import { RowSkeletons, Sk } from './Skeleton';
import { IconAlert, IconSearch } from './Icons';

// The React version of ../src/Browse.tsrx: 3,000 products in a List. Only the rows on screen
// (and one screen around them) exist; scrolling rebinds a fixed pool of rows to other products
// instead of creating views.
const ROW_H = 88;
const FILTERS = [
  { id: 'all', label: 'All' },
  ...CATEGORIES.map((c: { id: string; label: string }) => ({ id: c.id, label: c.label })),
];
const keyOf = (p: Product) => p.id;

function Row({ product: p, onOpen }: { product: Product; onOpen: (p: Product) => void }) {
  return (
    <Pressable
      className="row"
      accessibilityRole="button"
      accessibilityLabel={p.name + ', ' + money(p.price)}
      onPress={() => onOpen(p)}
    >
      <View className="tile" style={{ width: 64, height: 64 }}>
        <Photo art={p.art} />
      </View>
      <View className="row-body">
        <Text className="row-name">{p.name}</Text>
        <Text className="row-meta">{p.maker + ' · ' + p.rating + ' rating'}</Text>
      </View>
      <View className="row-side">
        <Text className="price">{money(p.price)}</Text>
        {p.was ? <Text className="was">{'was ' + money(p.was)}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Browse(props: { filter?: string; loading: boolean; onOpen: (p: Product) => void }) {
  const [filter, setFilter] = useState(props.filter ?? 'all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const items: Product[] =
    filter === 'all' && q === ''
      ? PRODUCTS
      : PRODUCTS.filter(
          (p: Product) =>
            (filter === 'all' || p.cat === filter) &&
            (q === '' || p.name.toLowerCase().includes(q) || p.maker.toLowerCase().includes(q)),
        );
  const refresh = useSig(refresh$);
  const { onOpen } = props;
  const renderItem = useCallback(({ item }: { item: Product }) => <Row product={item} onOpen={onOpen} />, [onOpen]);
  // Each keystroke filters: React's onChange of a text field runs on every edit, on native as in
  // React DOM.

  return (
    <>
      <View className="find">
        <View className="search">
          <IconSearch size={18} />
          <TextInput
            className="field"
            placeholder="Search products or makers"
            accessibilityLabel="Search products"
            autoCorrect={false}
            value={query}
            onChangeText={setQuery}
          />
        </View>
        <View className="chips" accessibilityRole="tablist" accessibilityLabel="Category">
          {FILTERS.map((f) => (
            <Pressable
              key={f.id}
              className={f.id === filter ? 'chip on' : 'chip'}
              accessibilityRole="tab"
              accessibilityState={{ selected: f.id === filter }}
              onPress={() => setFilter(f.id)}
            >
              <Text style={{ fontSize: 14 }}>{f.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {refresh === 'error' && (
        <View className="notice" accessibilityRole="alert">
          <IconAlert className="icon notice-icon" />
          <Text className="notice-text">Couldn't refresh the catalog. Prices may be a few minutes old.</Text>
          <Pressable accessibilityRole="button" className="btn btn-sm" onPress={refreshNow}>
            <Text style={{ fontSize: 14 }}>Try again</Text>
          </Pressable>
        </View>
      )}

      {props.loading ? (
        <View className="section" accessibilityLabel="Loading products">
          <View className="count">
            <Sk w={128} h={18} />
            <Sk w={120} h={13} />
          </View>
          <RowSkeletons count={7} />
        </View>
      ) : items.length === 0 ? (
        <View className="empty">
          <View className="empty-icon">
            <IconSearch />
          </View>
          <Text className="empty-title">No products match</Text>
          <Text className="empty-body">
            {q !== ''
              ? 'Nothing found for "' + query.trim() + '". Try a maker like "Halden" or a word like "lamp".'
              : 'Nothing in this category yet.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            className="btn btn-sm"
            onPress={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            <Text style={{ fontSize: 14 }}>{q !== '' ? 'Clear search' : 'Show all products'}</Text>
          </Pressable>
        </View>
      ) : (
        <View className="section" accessibilityLabel="Products">
          <View className="count">
            <Text className="section-title">{groupN(items.length) + ' products'}</Text>
            <Text className="muted">Sorted by popularity</Text>
          </View>
          <List data={items} itemHeight={ROW_H} keyExtractor={keyOf} renderItem={renderItem} />
        </View>
      )}
    </>
  );
}
