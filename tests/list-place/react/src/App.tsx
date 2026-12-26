/** @jsxImportSource @bake-native/react */
import { List, Pressable, Text, View } from '@bake-native/react';
import type { ListHandle } from '@bake-native/react';
import { useRef, useState } from 'react';

// Issue 1170: a List keeps the row that the reader looks at in its place when rows come or go above it.
// The chat starts at its last row, its first row is always the same, and older rows come behind that.
// The feed starts at its first row, and newer rows come before that one.
// The rows of the notes are higher than their estimate, so a scroll learns their height on its way.
const rows = Array.from({ length: 40 }, (_, i) => 'r' + i);
const FEED_ROW = 50;
const HEIGHT = rows.length * FEED_ROW;
const NOTE_ROW = 50;
const chatRow = (row: string) => (Number(row.slice(1)) % 2 ? 40 : 56);

/** What the feed does while it scrolls. `place` is its offset without the rows above r0, `height` the height of
 * its content in the same event, and `from` the last place before new rows were there. */
type Motion = {
  arms: 'now' | 'later' | null;
  place: number;
  height: number;
  start: number;
  from: number | null;
  back: number;
};

export default function App() {
  const chat = useRef<ListHandle>(null);
  const feed = useRef<ListHandle>(null);
  const notes = useRef<ListHandle>(null);
  const [noteCount, setNoteCount] = useState(40);
  const [more, setMore] = useState(0);
  const [seen, setSeen] = useState('Still');
  const motion = useRef<Motion>({ arms: null, place: 0, height: HEIGHT, start: 0, from: null, back: 0 });
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  const extra = Array.from({ length: more }, (_, i) => 'm' + (more - 1 - i));

  const add = () => setMore((n) => n + 2);
  const arm = (arms: 'now' | 'later') => () => {
    const { place, height } = motion.current;
    motion.current = { arms, place, height, start: place, from: null, back: 0 };
    setSeen('Armed at ' + Math.round(place));
  };
  const report = () => {
    const { place, start, from, back } = motion.current;
    setSeen(`Went ${Math.round(place - start)}, on ${Math.round(place - from!)}, back ${Math.round(back)}`);
  };
  const onScroll = ({ scrollOffset, contentHeight }: { scrollOffset: number; contentHeight: number }) => {
    const m = motion.current;
    const place = scrollOffset - (contentHeight - HEIGHT);
    // The first event with the new rows. An event of before them has the old offset and the old height.
    if (contentHeight > m.height + 1) m.from = m.place;
    m.height = contentHeight;
    m.back = Math.max(m.back, m.place - place);
    m.place = place;
    if (m.arms && Math.abs(place - m.start) > 30) {
      if (m.arms === 'now') add();
      else setTimeout(add, 150);
      m.arms = null;
    }
    if (m.from === null) return;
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
  // The rows come in the same event, so before the first frame of the scroll.
  const glideAndAdd = () => {
    feed.current?.scrollToIndex({ index: more + 30, animated: true });
    add();
  };
  const toNote = (index: number, animated: boolean) => () => notes.current?.scrollToIndex({ index, animated });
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
        {button('Glide, add', glideAndAdd)}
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
      <View className="lists">
        <View>
          <Text className="edge" testID="note-edge">
            Notes
          </Text>
          <List
            ref={notes}
            className="notes"
            style={{}}
            data={Array.from({ length: noteCount }, (_, i) => 'n' + i)}
            keyExtractor={(item) => item}
            estimatedItemHeight={40}
            renderItem={row('note', () => NOTE_ROW)}
          />
        </View>
        <View className="beside">
          {button('Note 20', toNote(20, true))}
          {button('Add note', () => setNoteCount((n) => n + 1))}
          {button('Last note', toNote(noteCount - 1, true))}
          {button('Last note now', toNote(noteCount - 1, false))}
        </View>
      </View>
    </View>
  );
}
