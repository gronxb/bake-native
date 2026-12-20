import { useState } from 'react';
import { Pressable, Text, View, installMeasureOnlyCanvas } from '@bake-native/react';
import { Editorial } from './Editorial';
import { Bubbles } from './Bubbles';
import { Chat } from './Chat';
import '../../src/styles.css';

// The React version of examples/pretext (src/App.tsrx), on the same models and stylesheet.
// Pretext (github.com/chenglou/pretext) creates its own OffscreenCanvas to measure text. On
// native targets that canvas measures through the host's text system and draws nothing.
installMeasureOnlyCanvas();

const TABS = [
  { id: 'editorial', label: 'Editorial', on: 'tab on', off: 'tab' },
  { id: 'bubbles', label: 'Bubbles', on: 'tab on', off: 'tab' },
  { id: 'chat', label: '10k chat', on: 'tab on', off: 'tab' },
];

export default function App() {
  const [tab, setTab] = useState('editorial');
  return (
    <View accessibilityRole="main" className="app">
      <View accessibilityRole="banner" className="bar">
        <View className="brand">
          <Text className="eyebrow">Pretext on BakeNative</Text>
          <Text className="title">Text layout without a DOM</Text>
        </View>
        <View accessibilityRole="navigation" className="tabs">
          {TABS.map((t) => (
            <Pressable
              className={tab === t.id ? t.on : t.off}
              key={t.id}
              accessibilityRole="button"
              accessibilityLabel={t.label}
              onPress={() => setTab(t.id)}
            >
              {t.label}
            </Pressable>
          ))}
        </View>
      </View>
      <View className="content">
        {tab === 'editorial' ? <Editorial /> : tab === 'bubbles' ? <Bubbles /> : <Chat />}
      </View>
    </View>
  );
}
