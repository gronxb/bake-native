/** @jsxImportSource @bake-native/react */
import { Pressable, View } from '@bake-native/react';
import { TabBar } from '@bake-native/react/ui';
import { useState } from 'react';

const TABS = [
  { id: 'home', title: 'Home', icon: 'home' },
  { id: 'saved', title: 'Saved', icon: 'star' },
] as const;

// What a press gives focus to. The focus ring (`:focus-visible`) is a larger height, so a test can read it from the
// accessibility tree. "Box" is a View, which stands for a <div>: a press gives it no focus.
export default function App() {
  const [tab, setTab] = useState('home');
  return (
    <View className="page">
      <Pressable className="control" role="tab" accessibilityLabel="Tab" onPress={() => {}} />
      <Pressable className="control" accessibilityLabel="No listener" />
      <View className="control" role="tab" aria-label="Box" onClick={() => {}} />
      <TabBar tabs={[...TABS]} selected={tab} onSelect={setTab} />
    </View>
  );
}
