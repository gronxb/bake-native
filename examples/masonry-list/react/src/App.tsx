import { useRef, useState } from 'react';
import { MasonryList, Pressable, Text, View } from '@bake-native/react';
import type { ListHandle } from '@bake-native/react';
import { columnsForWidth, createCard, initialCards } from '../../src/photos.js';
import '../../src/styles.css';

export default function App() {
  const listRef = useRef<ListHandle>(null);
  const nextId = useRef(40);
  const prependedId = useRef(0);
  const manualCols = useRef(false);
  const [cards, setCards] = useState(() => initialCards(40));
  const [columns, setColumns] = useState(2);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const pickCols = (n: number) => {
    manualCols.current = true;
    setColumns(n);
  };

  const handleLayout = (e: { nativeEvent?: { layout?: { width?: number } } }) => {
    if (manualCols.current) return;
    const width = e?.nativeEvent?.layout?.width ?? 0;
    if (width > 0) setColumns(columnsForWidth(width));
  };

  const toggleExpand = (id: string) => {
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

  return (
    <View className="masonry-page" onLayout={handleLayout}>
      <View className="masonry-header">
        <View className="masonry-top-row">
          <Text className="masonry-title">Masonry Feed</Text>
          <Text className="masonry-meta" testID="masonry-meta">{`${columns} cols · ${cards.length} cards`}</Text>
        </View>
        <View className="masonry-bar">
          {[2, 3, 4].map((n) => (
            <Pressable
              key={n}
              className={columns === n ? 'masonry-btn masonry-btn-active' : 'masonry-btn'}
              accessibilityRole="button"
              accessibilityLabel={`${n} cols`}
              onPress={() => pickCols(n)}
            >
              <Text className="masonry-btn-text">{`${n} cols`}</Text>
            </Pressable>
          ))}
          <Pressable
            className="masonry-btn"
            accessibilityRole="button"
            accessibilityLabel="Prepend 2"
            onPress={prependCards}
          >
            <Text className="masonry-btn-text">Prepend 2</Text>
          </Pressable>
          <Pressable
            className="masonry-btn"
            accessibilityRole="button"
            accessibilityLabel="Append 4"
            onPress={appendCards}
          >
            <Text className="masonry-btn-text">Append 4</Text>
          </Pressable>
          <Pressable
            className="masonry-btn"
            accessibilityRole="button"
            accessibilityLabel="Card 20"
            onPress={() => listRef.current?.scrollToIndex({ index: 20 })}
          >
            <Text className="masonry-btn-text">Card 20</Text>
          </Pressable>
          <Pressable
            className="masonry-btn"
            accessibilityRole="button"
            accessibilityLabel="Top"
            onPress={() => listRef.current?.scrollToOffset({ offset: 0 })}
          >
            <Text className="masonry-btn-text">Top</Text>
          </Pressable>
        </View>
      </View>
      <View className="masonry-edge" testID="masonry-edge" />
      <MasonryList
        ref={listRef}
        data={cards}
        numColumns={columns}
        columnWrapperStyle={{ gap: 10 }}
        estimatedItemHeight={200}
        keyExtractor={(item) => item.id}
        style={{ flex: 1 }}
        className="masonry-feed"
        renderItem={({ item }) => {
          const isOpen = expanded.has(item.id);
          return (
            <Pressable
              className="masonry-card"
              testID={'masonry-' + item.id}
              accessibilityRole="button"
              accessibilityLabel={item.title}
              onPress={() => toggleExpand(item.id)}
            >
              <View className="masonry-media" style={{ height: item.mediaHeight, backgroundColor: item.bg }}>
                <View className="masonry-badge">
                  <Text className="masonry-badge-text" style={{ color: item.accent }}>
                    {item.tag}
                  </Text>
                </View>
                <Text className="masonry-dim">{`${item.mediaHeight}px`}</Text>
              </View>
              <View className="masonry-body">
                <Text className="masonry-card-title">{item.title}</Text>
                <Text className="masonry-card-caption">{item.caption}</Text>
                {isOpen ? (
                  <Text className="masonry-card-extra" testID={'masonry-extra-' + item.id}>
                    {item.extra}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}
