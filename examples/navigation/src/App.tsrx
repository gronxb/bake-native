import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Header } from '@bake-native/octane/ui';

// A CSS page under the system navigation bar. Switch the header style; scroll to see the large
// title collapse into the bar; the bar buttons call back into the page.
const PEOPLE = Array.from({ length: 40 }, (_, i) => ({
  id: i,
  name: ['Ada', 'Grace', 'Linus', 'Margaret', 'Dennis', 'Barbara', 'Ken', 'Frances'][i % 8] + ' ' + (i + 1),
  color: ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'][i % 6],
}));

export function App() @{
  const [mode, setMode] = useState('large');
  const [starred, setStarred] = useState(0);

  <>
    <Header
      title="Contacts"
      subtitle={starred + ' starred'}
      largeTitle={mode === 'large'}
      transparent={mode === 'transparent'}
      titleColor={mode === 'transparent' ? '#ffffff' : undefined}
      tintColor={mode === 'transparent' ? '#ffffff' : '#0f766e'}
      rightItems={[{ id: 'star', systemImage: 'star.fill', badge: starred > 0 ? starred : undefined }, { id: 'add', systemImage: 'plus' }]}
      onItemPress={(id) => { if (id === 'star') setStarred(starred + 1); }}
    />
    @if (mode === 'transparent') {
      <View class="hero"><Text accessibilityRole="heading" class="heading">Under the bar</Text></View>
    }
    <View class="mode">
      <Pressable class={mode === 'large' ? 'action on' : 'action'} onPress={() => setMode('large')}>Large title</Pressable>
      <Pressable class={mode === 'inline' ? 'action on' : 'action'} onPress={() => setMode('inline')}>Inline</Pressable>
      <Pressable class={mode === 'transparent' ? 'action on' : 'action'} onPress={() => setMode('transparent')}>Transparent</Pressable>
    </View>
    @for (const p of PEOPLE; key p.id) {
      <View class="row">
        <View class="avatar" style={{ backgroundColor: p.color }}>{p.name[0]}</View>
        <View>
          <View class="name">{p.name}</View>
          <View class="sub">{'Tap ★ in the bar · ' + starred}</View>
        </View>
      </View>
    }
  </>
}
