import { List, Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

const rows = Array.from({ length: 40 }, (_, i) => 'r' + i);
const FEED_ROW = 50;
const HEIGHT = rows.length * FEED_ROW;
const NOTE_ROW = 50;
const ANSWER_ROW = 60;
const chatRow = (row) => (Number(row.slice(1)) % 2 ? 40 : 56);

function Button({ label, onPress }) @{
  <Pressable class="btn" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>
}

function Row({ name, item, height }) @{
  <View class="row" style={{ height: height + 'px' }}><Text testID={name + '-' + item}>{item}</Text></View>
}

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const chat = useRef(null);
  const feed = useRef(null);
  const notes = useRef(null);
  const answers = useRef(null);
  const [noteCount, setNoteCount] = useState(40);
  const [open, setOpen] = useState(false);
  const [notesAtEnd, setNotesAtEnd] = useState(false);
  const [more, setMore] = useState(0);
  const [visibleRows, setVisibleRows] = useState('Waiting');
  const [seen, setSeen] = useState('Still');
  const motion = useRef({ arms: null, place: 0, height: HEIGHT, start: 0, from: null, called: null, back: 0 });
  const quiet = useRef(undefined);
  const extra = Array.from({ length: more }, (_, i) => 'm' + (more - 1 - i));

  const add = () => setMore((n) => n + 2);
  const arm = (arms) => () => {
    const { place, height } = motion.current;
    motion.current = { arms, place, height, start: place, from: null, called: null, back: 0 };
    setSeen('Armed at ' + Math.round(place));
  };
  const report = () => {
    const { place, start, from, called, back } = motion.current;
    if (called !== null) return setSeen('Called at ' + Math.round(called) + ', rests at ' + Math.round(place));
    setSeen('Went ' + Math.round(place - start) + ', on ' + Math.round(place - from) + ', back ' + Math.round(back));
  };
  // The reader flings the feed down, and the app calls it up to row 2 before it stands still.
  const goBack = () => {
    motion.current.called = motion.current.place;
    feed.current?.scrollToIndex({ index: more + 2, animated: true });
  };
  const onScroll = ({ scrollOffset, contentHeight }) => {
    const m = motion.current;
    const place = scrollOffset - (contentHeight - HEIGHT);
    // The first event with the new rows. An event of before them has the old offset and the old height.
    if (contentHeight > m.height + 1) m.from = m.place;
    m.height = contentHeight;
    m.back = Math.max(m.back, m.place - place);
    m.place = place;
    if (m.arms && Math.abs(place - m.start) > 30) {
      if (m.arms === 'now') add();
      else setTimeout(m.arms === 'later' ? add : goBack, 150);
      m.arms = null;
    }
    if (m.from === null && m.called === null) return;
    clearTimeout(quiet.current);
    quiet.current = setTimeout(report, 500);
  };
  const both = (run) => () => {
    run(chat.current);
    run(feed.current);
  };
  const glide = () => {
    feed.current?.scrollToIndex({ index: more + 30, animated: true });
    setTimeout(() => setMore((n) => n + 2), 100);
  };
  const glideAndAdd = () => {
    feed.current?.scrollToIndex({ index: more + 30, animated: true });
    add();
  };
  const toNote = (index, animated) => () => notes.current?.scrollToIndex({ index, animated });

  <View class="page">
    <View class="buttons">
      <Button label="Top" onPress={both((list) => list?.scrollToOffset({ offset: 0, animated: false }))} />
      <Button label="Row 8" onPress={both((list) => list?.scrollToIndex({ index: more + 8, animated: false }))} />
      <Button label="Add" onPress={() => setMore((n) => n + 2)} />
      <Button label="Remove" onPress={() => setMore((n) => Math.max(0, n - 2))} />
      <Button label="Row 2 on fling" onPress={arm('back')} />
    </View>
    <View class="buttons">
      <Button label="Glide" onPress={glide} />
      <Button label="Glide, add" onPress={glideAndAdd} />
      <Button label="Add on drag" onPress={arm('now')} />
      <Button label="Add on fling" onPress={arm('later')} />
    </View>
    <Text testID="more">{'More ' + more}</Text>
    <Text testID="seen">{seen}</Text>
    <View class="lists">
      <View>
        <Text class="edge" testID="chat-edge">Chat</Text>
        <List ref={chat} class="list" style={{}} data={['m-', ...extra, ...rows]} keyExtractor={(item) => item}
          estimatedItemHeight={48} stickyToBottom alignToEnd
          renderItem={({ item }) => <Row name="chat" item={item} height={chatRow(item)} />} />
      </View>
      <View>
        <Text class="edge" testID="feed-edge">{visibleRows}</Text>
        <List ref={feed} class="list" style={{}} data={[...extra, ...rows]} keyExtractor={(item) => item}
          itemHeight={FEED_ROW} onScroll={onScroll}
          onVisibleItemsChange={({ indices }) => setVisibleRows(indices.join(','))}
          renderItem={({ item }) => <Row name="feed" item={item} height={FEED_ROW} />} />
      </View>
    </View>
    <View class="lists">
      <View>
        <Text class="edge" testID="note-edge">Notes</Text>
        @if (open) {
          <View onLayout={() => answers.current?.scrollToEnd({ animated: false })}>
            <List ref={answers} class="notes" style={{}} data={Array.from({ length: noteCount - 36 }, (_, i) => 'a' + i)}
              keyExtractor={(item) => item} estimatedItemHeight={20} stickyToBottom
              renderItem={({ item }) => <Row name="answer" item={item} height={ANSWER_ROW} />} />
          </View>
        } @else {
          <List ref={notes} class="notes" style={{}} data={Array.from({ length: noteCount }, (_, i) => 'n' + i)}
            keyExtractor={(item) => item} estimatedItemHeight={40} onScroll={({ isAtEnd }) => setNotesAtEnd(isAtEnd)}
            renderItem={({ item }) => <Row name="note" item={item} height={NOTE_ROW} />} />
        }
        <Button label="Open answers" onPress={() => setOpen(true)} />
      </View>
      <View class="beside">
        <Button label="Note 20" onPress={toNote(20, true)} />
        <Button label="Add note" onPress={() => setNoteCount((n) => n + 1)} />
        <Button label="Last note" onPress={toNote(noteCount - 1, true)} />
        <Button label="Last note now" onPress={toNote(noteCount - 1, false)} />
        <Text testID="notes-at-end">{notesAtEnd ? 'At the end' : 'Not at the end'}</Text>
      </View>
    </View>
  </View>
}
