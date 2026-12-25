/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, View } from '@bake-native/react';
import type { ListHandle } from '@bake-native/react';
import { useRef, useState } from 'react';

// Issue 1170: a List keeps the row that the reader looks at in its place when rows come or go above it.
// The chat starts at its last row, its first row is always the same, and older rows come behind that.
// The feed starts at its first row, and newer rows come before that one.
const rows = Array.from({ length: 40 }, (_, i) => 'r' + i);
const FEED_ROW = 50;
const chatRow = (row: string) => (Number(row.slice(1)) % 2 ? 40 : 56);

/** What the feed does while it scrolls. `place` is its offset without the rows that `came` on the way. */
type Motion = { arms: 'now' | 'later' | null; came: number; place: number; start: number; from: number; back: number };

export default function App() {
  const chat = useRef<ListHandle>(null);
  const feed = useRef<ListHandle>(null);
  const [more, setMore] = useState(0);
  const [seen, setSeen] = useState('Still');
  const motion = useRef<Motion>({ arms: null, came: 0, place: 0, start: 0, from: 0, back: 0 });
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  const extra = Array.from({ length: more }, (_, i) => 'm' + (more - 1 - i));

  const add = () => {
    const m = motion.current;
    m.came = 2 * FEED_ROW;
    m.from = m.place;
    setMore((n) => n + 2);
  };
  const arm = (arms: 'now' | 'later') => () => {
    const offset = motion.current.place + motion.current.came;
    motion.current = { arms, came: 0, place: offset, start: offset, from: offset, back: 0 };
    setSeen('Armed');
  };
  const report = () => {
    const { place, start, from, back } = motion.current;
    setSeen(`Went ${Math.round(place - start)}, on ${Math.round(place - from)}, back ${Math.round(back)}`);
  };
  const onScroll = ({ scrollOffset }: { scrollOffset: number }) => {
    const m = motion.current;
    const place = scrollOffset - m.came;
    m.back = Math.max(m.back, m.place - place);
    m.place = place;
    if (m.arms && Math.abs(place - m.start) > 30) {
      if (m.arms === 'now') add();
      else setTimeout(add, 150);
      m.arms = null;
    }
    if (m.came === 0) return;
    clearTimeout(quiet.current);
    quiet.current = setTimeout(report, 500);
  };
  const both = (run: (list: ListHandle | null) => void) => () => {
    run(chat.current);
    run(feed.current);
  };
  const glide = () => {
    feed.current?.scrollToIndex({ index: more + 30, animated: true });
    setTimeout(() => setMore((n) => n + 2), 100);
  };
  const button = (label: string, onPress: () => void) => (
    <Pressable className="btn" accessibilityLabel={label} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  );
  const row = (name: string, height: (row: string) => number) => (props: { item: string }) => (
    <View className="row" style={{ height: height(props.item) }}>
      <Text testID={name + '-' + props.item}>{props.item}</Text>
    </View>
  );
  return (
    <View className="page">
      <View className="buttons">
        {button(
          'Top',
          both((list) => list?.scrollToOffset({ offset: 0, animated: false })),
        )}
        {button(
          'Row 8',
          both((list) => list?.scrollToIndex({ index: more + 8, animated: false })),
        )}
        {button('Add', () => setMore((n) => n + 2))}
        {button('Remove', () => setMore((n) => Math.max(0, n - 2)))}
      </View>
      <View className="buttons">
        {button('Glide', glide)}
        {button('Add on drag', arm('now'))}
        {button('Add on fling', arm('later'))}
      </View>
      <Text testID="more">{`More ${more}`}</Text>
      <Text testID="seen">{seen}</Text>
      <View className="lists">
        <View>
          <Text className="edge" testID="chat-edge">
            Chat
          </Text>
          <List
            ref={chat}
            className="list"
            style={{}}
            data={['m-', ...extra, ...rows]}
            keyExtractor={(item) => item}
            estimatedItemHeight={48}
            stickyToBottom
            alignToEnd
            renderItem={row('chat', chatRow)}
          />
        </View>
        <View>
          <Text className="edge" testID="feed-edge">
            Feed
          </Text>
          <List
            ref={feed}
            className="list"
            style={{}}
            data={[...extra, ...rows]}
            keyExtractor={(item) => item}
            itemHeight={FEED_ROW}
            onScroll={onScroll}
            renderItem={row('feed', () => FEED_ROW)}
          />
        </View>
      </View>
    </View>
  );
}
