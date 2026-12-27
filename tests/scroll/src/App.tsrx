import { KeyboardAwareScrollView, ScrollView, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// Inner scroll containers, the same on every target: a header above a vertical list
// (overflow-y: auto), a horizontal card strip (overflow-x: auto), and a scrolling panel with a
// strip and a text field inside it (nested scrolling, the keyboard inside an inner scroller).
// The list's onScroll writes its scrollTop into the header (the element's `scroll` event).
// Below them a tall block makes the page itself scroll, and one more container sits far below the
// first screen (iOS makes its views only when the page comes near: its extent must follow). Last, a
// right-to-left strip that starts at its right end and writes its scrollLeft below itself, and a box
// with column-reverse, which starts at its lower end and writes its scrollTop.
// Fixed px sizes only: tests/e2e/parity5 compares this screen node by node with Chromium.
const ROWS = Array.from({ length: 24 }, (_, i) => i + 1);
const CARDS = Array.from({ length: 10 }, (_, i) => i + 1);
const CHIPS = Array.from({ length: 8 }, (_, i) => i + 1);

export function App() @{
  const [top, setTop] = useState(0);
  const [left, setLeft] = useState(0);
  const [up, setUp] = useState(0);

  <View accessibilityRole="main" class="page">
    <View accessibilityRole="banner" class="head">
      <Text accessibilityRole="heading" class="title">Inner scroll</Text>
      <Text class="status" testID="status">{'list scrollTop ' + top}</Text>
    </View>
    <ScrollView class="list" testID="list" onScroll={(e) => setTop(Math.round(e.target.scrollTop))}>
      @for (const r of ROWS; key r) {
        <View class="row">
          <Text class="row-n">{String(r)}</Text>
          <Text class="row-label">{'Row ' + r}</Text>
        </View>
      }
    </ScrollView>
    <ScrollView horizontal class="strip" testID="strip">
      @for (const c of CARDS; key c) {
        <View class="card">{'Card ' + c}</View>
      }
    </ScrollView>
    <KeyboardAwareScrollView class="panel" testID="panel" contentContainerClass="panel-content" bottomOffset={12}>
      <Text class="panel-text">A panel that scrolls on its own, with a strip of chips inside it.</Text>
      <ScrollView horizontal class="chips">
        @for (const c of CHIPS; key c) {
          <Text class="chip">{'Chip ' + c}</Text>
        }
      </ScrollView>
      @for (const r of [1, 2, 3, 4, 5, 6]; key r) {
        <Text class="panel-text">{'Paragraph ' + r + ' of the panel, long enough to wrap onto a second line.'}</Text>
      }
      <TextInput class="field" testID="panel-field" placeholder="A field at the bottom" />
    </KeyboardAwareScrollView>
    <View class="spacer">The page scrolls past this block.</View>
    <ScrollView class="tail" testID="tail">
      @for (const r of [1, 2, 3, 4, 5, 6, 7, 8]; key r) {
        <View class="tail-row">{'Tail row ' + r}</View>
      }
    </ScrollView>
    <ScrollView
      horizontal
      class="mirror"
      testID="mirror"
      onScroll={(e) => setLeft(Math.round(e.target.scrollLeft))}
    >
      @for (const c of [1, 2, 3]; key c) {
        <View class="side">{'Side ' + c}</View>
      }
    </ScrollView>
    <Text class="status" testID="mirror-status">{'mirror scrollLeft ' + left}</Text>
    <ScrollView
      class="chat"
      style={{ flexDirection: 'column-reverse' }}
      testID="chat"
      onScroll={(e) => setUp(Math.round(e.target.scrollTop))}
    >
      @for (const c of [1, 2, 3]; key c) {
        <View class="line">{'Line ' + c}</View>
      }
    </ScrollView>
    <Text class="status" testID="chat-status">{'chat scrollTop ' + up}</Text>
  </View>
}
