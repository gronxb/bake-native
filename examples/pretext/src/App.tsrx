import { BOOT } from './boot.js';
import { useState } from 'octane';
import { Pressable, Text, View, installMeasureOnlyCanvas } from '@bake-native/octane';
import { Editorial } from './Editorial.tsrx';
import { Bubbles } from './Bubbles.tsrx';
import { Chat } from './Chat.tsrx';

// Pretext (github.com/chenglou/pretext) creates its own OffscreenCanvas to measure text. On
// native targets that canvas measures through the host's text system and draws nothing.
installMeasureOnlyCanvas();
void BOOT;

const TABS = [
  { id: 'editorial', label: 'Editorial', on: 'tab on', off: 'tab' },
  { id: 'bubbles', label: 'Bubbles', on: 'tab on', off: 'tab' },
  { id: 'chat', label: '10k chat', on: 'tab on', off: 'tab' },
];

export function App() @{
  const [tab, setTab] = useState('editorial');
  <View accessibilityRole="main" class="app">
    <View accessibilityRole="banner" class="bar">
      <View class="brand">
        <Text class="eyebrow">Pretext on BakeNative</Text>
        <Text class="title">Text layout without a DOM</Text>
      </View>
      <View accessibilityRole="navigation" class="tabs">
        @for (const t of TABS; key t.id) {
          <Pressable class={tab === t.id ? t.on : t.off} accessibilityRole="button" accessibilityLabel={t.label} onPress={() => setTab(t.id)}>{t.label}</Pressable>
        }
      </View>
    </View>
    <View class="content">
      @if (tab === 'editorial') {
        <Editorial />
      } @else if (tab === 'bubbles') {
        <Bubbles />
      } @else {
        <Chat />
      }
    </View>
  </View>
}
