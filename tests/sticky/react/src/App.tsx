import { Pressable, ScrollView, Text, View } from '@bake-native/react';
import { useRef, useState, type PointerEvent } from 'react';
import '../../src/styles.css';

// The page scrolls behind the stationary footer and edge gesture pad.
// The transformed cards keep their own toasts as the page moves.
const GROUPS = ['A', 'B'];
const ROWS = [1, 2, 3, 4, 5, 6];
const ITEMS = Array.from({ length: 14 }, (_, i) => i + 1);
const CELLS = Array.from({ length: 8 }, (_, i) => i + 1);
const WEB = import.meta.env.BAKE_TARGET === 'web';

/** The level bar uses its footer-relative layout on native and viewport coordinates on web. */
type Box = { x: number; width: number };

export default function App() {
  const [level, setLevel] = useState(0);
  const [edgeMoves, setEdgeMoves] = useState(0);
  const [pops, setPops] = useState(0);
  const box = useRef<Box>({ x: 0, width: 0 });
  const drag = useRef(-1);
  const at = (e: PointerEvent<Element>) => {
    const { x, width } = box.current;
    if (width > 0) setLevel(Math.round(Math.min(1, Math.max(0, (e.clientX - x) / width)) * 10));
  };
  return (
    <View accessibilityRole="main" className="viewport">
      <ScrollView className="page">
        <View accessibilityRole="banner" className="bar" testID="bar">
          <Text accessibilityRole="heading" className="title">
            Sticky
          </Text>
        </View>
        <View className="pop-anchor">
          <Pressable className="pop" testID="pop" onPress={() => setPops((n) => n + 1)}>
            {'Popover ' + pops}
          </Pressable>
        </View>
        <View className="card-tz" testID="card-tz">
          <Text>TranslateZ card</Text>
          <View className="card-tz-toast" testID="card-tz-toast">
            Fixed in translateZ card
          </View>
        </View>
        {GROUPS.map((g) => (
          <View className="group" key={g}>
            <Text accessibilityRole="heading" className="group-head">
              {'Group ' + g}
            </Text>
            {ROWS.map((r) => (
              <View className="row" key={r}>
                {'Row ' + g + r}
              </View>
            ))}
          </View>
        ))}
        <ScrollView className="list" testID="list">
          <View className="list-head">Inner list</View>
          {ITEMS.map((i) => (
            <View className="item" key={i}>
              {'Item ' + i}
            </View>
          ))}
          <View className="list-foot">List footer</View>
        </ScrollView>
        <ScrollView horizontal className="strip" testID="strip">
          <View className="strip-label">Label</View>
          {CELLS.map((c) => (
            <View className="cell" key={c}>
              {'Cell ' + c}
            </View>
          ))}
        </ScrollView>
        <View className="card" testID="card">
          Transformed card
          <View className="card-toast" testID="card-toast">
            Fixed in the card
          </View>
        </View>
        <View className="spacer">The page scrolls past this block.</View>
      </ScrollView>
      <View className="edge-pad" testID="edge-pad" onPointerMove={() => setEdgeMoves((n) => n + 1)}>
        {edgeMoves > 0 ? 'Edge moved' : 'Edge'}
      </View>
      <View accessibilityRole="contentinfo" className="footer" testID="footer">
        Fixed footer
        <View
          className="level"
          testID="level"
          onLayout={(e) => {
            box.current = e.nativeEvent.layout;
          }}
          onPointerDown={(e) => {
            if (WEB) {
              const r = e.currentTarget.getBoundingClientRect();
              box.current = { x: r.left, width: r.width };
            }
            drag.current = e.pointerId;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            at(e);
          }}
          onPointerMove={(e) => {
            if (e.pointerId === drag.current) at(e);
          }}
          onPointerUp={() => {
            drag.current = -1;
          }}
          onPointerCancel={() => {
            drag.current = -1;
          }}
        >
          {'Level ' + level}
        </View>
      </View>
    </View>
  );
}
