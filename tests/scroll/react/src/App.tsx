import { KeyboardAwareScrollView, ScrollView, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';
import '../../src/styles.css';

// The React version of tests/scroll (src/App.tsrx), on the same stylesheet: inner scroll
// containers, a header above a vertical list (overflow-y: auto), a horizontal card strip
// (overflow-x: auto), and a scrolling panel with a strip and a text field inside it. The list's
// onScroll writes its scrollTop into the header. Below them a tall block makes the page itself
// scroll, and one more container sits far below the first screen. Last, a right-to-left strip that
// starts at its right end and writes its scrollLeft below itself, and a box with column-reverse, which
// starts at its lower end and writes its scrollTop.
const ROWS = Array.from({ length: 24 }, (_, i) => i + 1);
const CARDS = Array.from({ length: 10 }, (_, i) => i + 1);
const CHIPS = Array.from({ length: 8 }, (_, i) => i + 1);
const PARAGRAPHS = [1, 2, 3, 4, 5, 6];
const TAIL = [1, 2, 3, 4, 5, 6, 7, 8];
const SIDES = [1, 2, 3];

export default function App() {
  const [top, setTop] = useState(0);
  const [left, setLeft] = useState(0);
  const [up, setUp] = useState(0);

  return (
    <View accessibilityRole="main" className="page">
      <View accessibilityRole="banner" className="head">
        <Text accessibilityRole="heading" className="title sans">
          Inner scroll
        </Text>
        <Text className="status sans small" testID="status">
          {'list scrollTop ' + top}
        </Text>
      </View>
      <ScrollView
        className="list"
        testID="list"
        onScroll={(e) => setTop(Math.round((e as React.UIEvent).currentTarget.scrollTop))}
      >
        {ROWS.map((r) => (
          <View className="row" key={r}>
            <Text className="row-n sans small">{String(r)}</Text>
            <Text className="row-label sans small">{'Row ' + r}</Text>
          </View>
        ))}
      </ScrollView>
      <ScrollView horizontal className="strip" testID="strip">
        {CARDS.map((c) => (
          <View className="card" key={c}>
            {'Card ' + c}
          </View>
        ))}
      </ScrollView>
      <KeyboardAwareScrollView
        className="panel"
        testID="panel"
        contentContainerClassName="panel-content"
        bottomOffset={12}
      >
        <Text className="panel-text sans small">A panel that scrolls on its own, with a strip of chips inside it.</Text>
        <ScrollView horizontal className="chips">
          {CHIPS.map((c) => (
            <Text className="chip sans small" key={c}>
              {'Chip ' + c}
            </Text>
          ))}
        </ScrollView>
        {PARAGRAPHS.map((r) => (
          <Text className="panel-text sans small" key={r}>
            {'Paragraph ' + r + ' of the panel, long enough to wrap onto a second line.'}
          </Text>
        ))}
        <TextInput className="field" testID="panel-field" placeholder="A field at the bottom" />
      </KeyboardAwareScrollView>
      <View className="spacer">The page scrolls past this block.</View>
      <ScrollView className="tail" testID="tail">
        {TAIL.map((r) => (
          <View className="tail-row" key={r}>
            {'Tail row ' + r}
          </View>
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        className="mirror"
        testID="mirror"
        onScroll={(e) => setLeft(Math.round((e as React.UIEvent).currentTarget.scrollLeft))}
      >
        {SIDES.map((c) => (
          <View className="side" key={c}>
            {'Side ' + c}
          </View>
        ))}
      </ScrollView>
      <Text className="status sans small" testID="mirror-status">
        {'mirror scrollLeft ' + left}
      </Text>
      <ScrollView
        className="chat"
        style={{ flexDirection: 'column-reverse' }}
        testID="chat"
        onScroll={(e) => setUp(Math.round((e as React.UIEvent).currentTarget.scrollTop))}
      >
        {SIDES.map((c) => (
          <View className="line" key={c}>
            {'Line ' + c}
          </View>
        ))}
      </ScrollView>
      <Text className="status sans small" testID="chat-status">
        {'chat scrollTop ' + up}
      </Text>
    </View>
  );
}
