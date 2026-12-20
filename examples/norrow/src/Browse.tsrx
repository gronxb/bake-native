import { useState } from 'octane';
import { Pressable, Text, TextInput, View, List } from '@bake-native/octane';
import { CATEGORIES, PRODUCTS, groupN, money } from './data.js';
import { refresh$, refreshNow } from './store.tsrx';
import { Photo } from './Photo.tsrx';
import { RowSkeletons, Sk } from './Skeleton.tsrx';
import { IconAlert, IconSearch } from './Icons.tsrx';

// Browse: 3,000 products in a List. Only the rows on screen (and one screen around them)
// exist; scrolling rebinds a fixed pool of rows to other products instead of creating views.
const ROW_H = 88;
const FILTERS = [{ id: 'all', label: 'All' }, ...CATEGORIES.map((c) => ({ id: c.id, label: c.label }))];

function Row(props) @{
  const p = props.product;
  <Pressable class="row" accessibilityRole="button" accessibilityLabel={p.name + ', ' + money(p.price)} onPress={() => props.onOpen(p)}>
    <View class="tile" style={{ width: '64px', height: '64px' }}><Photo art={p.art} /></View>
    <View class="row-body">
      <Text class="row-name">{p.name}</Text>
      <Text class="row-meta">{p.maker + ' · ' + p.rating + ' rating'}</Text>
    </View>
    <View class="row-side">
      <Text class="price">{money(p.price)}</Text>
      @if (p.was) {
        <Text class="was">{'was ' + money(p.was)}</Text>
      }
    </View>
  </Pressable>
}

export function Browse(props) @{
  const [filter, setFilter] = useState(props.filter ?? 'all');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const items = filter === 'all' && q === '' ? PRODUCTS : PRODUCTS.filter((p) => (filter === 'all' || p.cat === filter) && (q === '' || p.name.toLowerCase().includes(q) || p.maker.toLowerCase().includes(q)));
  const refresh = refresh$.get();
  const loading = props.loading;

  <>

    <View class="find">
      <View class="search">
        <IconSearch size={18} />
        <TextInput
          class="field"
          placeholder="Search products or makers"
          accessibilityLabel="Search products"
          autoCorrect={false}
          value={query}
          onChangeText={setQuery}
        />
      </View>
      <View class="chips" accessibilityRole="tablist" accessibilityLabel="Category">
        @for (const f of FILTERS; key f.id) {
          <Pressable class={f.id === filter ? 'chip on' : 'chip'} accessibilityRole="tab" accessibilityState={{ selected: f.id === filter }} onPress={() => setFilter(f.id)}>
            <Text>{f.label as string}</Text>
          </Pressable>
        }
      </View>
    </View>

    @if (refresh === 'error') {
      <View class="notice" accessibilityRole="alert">
        <IconAlert class="icon notice-icon" />
        <Text class="notice-text">Couldn't refresh the catalog. Prices may be a few minutes old.</Text>
        <Pressable accessibilityRole="button" class="btn btn-sm" onPress={refreshNow}><Text>Try again</Text></Pressable>
      </View>
    }

    @if (loading) {
      <View class="section" accessibilityLabel="Loading products">
        <View class="count">
          <Sk w="128px" h={18} />
          <Sk w="120px" h={13} />
        </View>
        <RowSkeletons count={7} />
      </View>
    } @else if (items.length === 0) {
      <View class="empty">
        <View class="empty-icon"><IconSearch /></View>
        <Text class="empty-title">No products match</Text>
        <Text class="empty-body">{q !== '' ? 'Nothing found for "' + query.trim() + '". Try a maker like "Halden" or a word like "lamp".' : 'Nothing in this category yet.'}</Text>
        <Pressable accessibilityRole="button" class="btn btn-sm" onPress={() => { setQuery(''); setFilter('all'); }}><Text>{q !== '' ? 'Clear search' : 'Show all products'}</Text></Pressable>
      </View>
    } @else {
      <View class="section" accessibilityLabel="Products">
        <View class="count">
          <Text class="section-title">{groupN(items.length) + ' products'}</Text>
          <Text class="muted">Sorted by popularity</Text>
        </View>
        <List data={items} itemHeight={ROW_H} renderItem={({ item: p }) => <Row product={p} onOpen={props.onOpen} />} />
      </View>
    }
  </>
}
