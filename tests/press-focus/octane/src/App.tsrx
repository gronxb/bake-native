import { Pressable, View } from '@bake-native/octane';
import { TabBar } from '@bake-native/octane/ui';
import { useState } from 'octane';

const TABS = [
  { id: 'home', title: 'Home', icon: 'home' },
  { id: 'saved', title: 'Saved', icon: 'star' },
];

// The Octane version of ../react: what a press gives focus to. The focus ring (`:focus-visible`) is a larger height,
// so a test can read it from the accessibility tree. "Box" is a View, which stands for a <div>: a press gives it no
// focus.
export function App() @{
  const [tab, setTab] = useState('home');

  <View class="page">
    <Pressable class="control" role="tab" accessibilityLabel="Tab" onPress={() => {}} />
    <Pressable class="control" accessibilityLabel="No listener" />
    <View class="control" role="tab" aria-label="Box" onClick={() => {}} />
    <TabBar tabs={TABS} selected={tab} onSelect={(id) => setTab(id)} />
  </View>
}
