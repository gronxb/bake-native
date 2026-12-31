import { useRef, useState } from 'octane';
import { List, Pressable, Text, View } from '@bake-native/octane';
import { columnsForWidth, createCard, highlights, initialCards } from './photos.js';
import './styles.css';

export default function App() @{
  const listRef = useRef(null);
  const nextId = useRef(40);
  const prependedId = useRef(0);
  const manualCols = useRef(false);
  const [cards, setCards] = useState(() => initialCards(40));
  const [featured, setFeatured] = useState(false);
  const [columns, setColumns] = useState(2);
  const [expanded, setExpanded] = useState(() => new Set());

  const pickCols = (n) => {
    manualCols.current = true;
    setColumns(n);
  };

  const handleLayout = (e) => {
    if (manualCols.current) return;
    const width = e?.nativeEvent?.layout?.width ?? 0;
    if (width > 0) setColumns(columnsForWidth(width));
  };

  const toggleExpand = (id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const prependCards = () => {
    const a = createCard(prependedId.current++, 'pre');
    const b = createCard(prependedId.current++, 'pre');
    setCards((prev) => [a, b, ...prev]);
  };

  const appendCards = () => {
    const added = [];
    for (let i = 0; i < 4; i++) added.push(createCard(nextId.current++));
    setCards((prev) => [...prev, ...added]);
  };

  <View class="masonry-page" onLayout={handleLayout}>
    <View class="masonry-header">
      <View class="masonry-top-row">
        <Text class="masonry-title">{'Masonry Feed'}</Text>
        <Text class="masonry-meta" testID="masonry-meta">{`${columns} cols · ${featured ? highlights.length : cards.length} cards`}</Text>
      </View>
      <View class="masonry-bar">
        <Pressable
          class={columns === 2 ? 'masonry-btn masonry-btn-active' : 'masonry-btn'}
          accessibilityRole="button"
          accessibilityLabel="2 cols"
          onPress={() => pickCols(2)}
        >
          <Text class="masonry-btn-text">{'2 cols'}</Text>
        </Pressable>
        <Pressable
          class={columns === 3 ? 'masonry-btn masonry-btn-active' : 'masonry-btn'}
          accessibilityRole="button"
          accessibilityLabel="3 cols"
          onPress={() => pickCols(3)}
        >
          <Text class="masonry-btn-text">{'3 cols'}</Text>
        </Pressable>
        <Pressable
          class={columns === 4 ? 'masonry-btn masonry-btn-active' : 'masonry-btn'}
          accessibilityRole="button"
          accessibilityLabel="4 cols"
          onPress={() => pickCols(4)}
        >
          <Text class="masonry-btn-text">{'4 cols'}</Text>
        </Pressable>
        <Pressable
          class="masonry-btn"
          accessibilityRole="button"
          accessibilityLabel="Highlights"
          onPress={() => setFeatured((show) => !show)}
        >
          <Text class="masonry-btn-text">{'Highlights'}</Text>
        </Pressable>
        <Pressable
          class="masonry-btn"
          accessibilityRole="button"
          accessibilityLabel="Prepend 2"
          onPress={prependCards}
        >
          <Text class="masonry-btn-text">{'Prepend 2'}</Text>
        </Pressable>
        <Pressable
          class="masonry-btn"
          accessibilityRole="button"
          accessibilityLabel="Append 4"
          onPress={appendCards}
        >
          <Text class="masonry-btn-text">{'Append 4'}</Text>
        </Pressable>
        <Pressable
          class="masonry-btn"
          accessibilityRole="button"
          accessibilityLabel="Card 20"
          onPress={() => listRef.current?.scrollToIndex({ index: 20 })}
        >
          <Text class="masonry-btn-text">{'Card 20'}</Text>
        </Pressable>
        <Pressable
          class="masonry-btn"
          accessibilityRole="button"
          accessibilityLabel="Top"
          onPress={() => listRef.current?.scrollToOffset({ offset: 0 })}
        >
          <Text class="masonry-btn-text">{'Top'}</Text>
        </Pressable>
      </View>
    </View>
    <View class="masonry-edge" testID="masonry-edge" />
    <List
      ref={listRef}
      data={featured ? highlights : cards}
      layout="masonry"
      numColumns={columns}
      isFullWidth={(item) => featured && (item.index === 0 || item.index === 3 || item.index === 5)}
      estimatedItemHeight={200}
      keyExtractor={(item) => item.id}
      style={{ flex: 1, gap: featured ? 8 : 10 }}
      class="masonry-feed"
      renderItem={({ item }) => {
        if (featured) {
          return (
            <View testID={'masonry-' + item.id} style={{ height: item.mediaHeight, backgroundColor: item.bg }}>
              <Text class="masonry-card-title">{item.title}</Text>
            </View>
          );
        }
        const isOpen = expanded.has(item.id);
        return (
          <View class="masonry-card" testID={'masonry-' + item.id}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={item.title}
              onPress={() => toggleExpand(item.id)}
            >
              <View class="masonry-media" style={{ height: item.mediaHeight, backgroundColor: item.bg }}>
                <View class="masonry-badge">
                  <Text class="masonry-badge-text" style={{ color: item.accent }}>{item.tag}</Text>
                </View>
                <Text class="masonry-dim">{`${item.mediaHeight}px`}</Text>
              </View>
              <View class="masonry-body">
                <Text class="masonry-card-title">{item.title}</Text>
                <Text class="masonry-card-caption">{item.caption}</Text>
              </View>
            </Pressable>
            @if (isOpen) {
              <Text class="masonry-card-extra" testID={'masonry-extra-' + item.id}>{item.extra}</Text>
            }
          </View>
        );
      }}
    />
  </View>
}
