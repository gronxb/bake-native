import { Pressable, ScrollView, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';

// The page scrolls inside a viewport with a stationary footer and edge gesture pad.
// Group headings and inner-list labels stick within their own scroll containers.
// The popover overflows a zero-height anchor and must still receive taps.
const GROUPS = ['A', 'B'];
const ROWS = [1, 2, 3, 4, 5, 6];
const ITEMS = Array.from({ length: 14 }, (_, i) => i + 1);
const CELLS = Array.from({ length: 8 }, (_, i) => i + 1);

function Group({ g }) @{
  <View class="group">
    <Text accessibilityRole="heading" class="group-head">{'Group ' + g}</Text>
    @for (const r of ROWS; key r) {
      <View class="row">{'Row ' + g + r}</View>
    }
  </View>
}

export function App() @{
  const [level, setLevel] = useState(0);
  const [edgeMoves, setEdgeMoves] = useState(0);
  const [pops, setPops] = useState(0);
  const levelRef = useRef(null);
  const box = useRef({ x: 0, width: 0 });
  const drag = useRef(-1);
  const at = (e) => {
    const { x, width } = box.current;
    if (width > 0) setLevel(Math.round(Math.min(1, Math.max(0, (e.clientX - x) / width)) * 10));
  };
  <View accessibilityRole="main" class="page">
    <View accessibilityRole="banner" class="bar" testID="bar">
        <Text accessibilityRole="heading" class="title">Sticky</Text>
      </View>
      <View class="pop-anchor">
        <Pressable class="pop" testID="pop" onPress={() => setPops((n) => n + 1)}>{'Popover ' + pops}</Pressable>
      </View>
      @for (const g of GROUPS; key g) {
        <Group g={g} />
      }
      <ScrollView class="list" testID="list">
        <View class="list-head">Inner list</View>
        @for (const i of ITEMS; key i) {
          <View class="item">{'Item ' + i}</View>
        }
        <View class="list-foot">List footer</View>
      </ScrollView>
      <ScrollView horizontal class="strip" testID="strip">
        <View class="strip-label">Label</View>
        @for (const c of CELLS; key c) {
          <View class="cell">{'Cell ' + c}</View>
        }
      </ScrollView>
      <View class="card" testID="card">
        Transformed card
        <View class="card-toast" testID="card-toast">Fixed in the card</View>
      </View>
      <View class="spacer">The page scrolls past this block.</View>
    <Pressable accessibilityRole="none" tabIndex={-1}
      class="edge-pad"
      testID="edge-pad"
      onPointerMove={() => setEdgeMoves((n) => n + 1)}
    >
      {edgeMoves > 0 ? 'Edge moved' : 'Edge'}
    </Pressable>
    <View accessibilityRole="contentinfo" class="footer" testID="footer">
      Fixed footer
      <Pressable accessibilityRole="none" tabIndex={-1}
        ref={levelRef}
        class="level"
        testID="level"
        onPointerDown={(e) => {
          levelRef.current?.measureInWindow((x, _y, width) => {
            box.current = { x, width };
          });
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
      </Pressable>
    </View>
  </View>
}
