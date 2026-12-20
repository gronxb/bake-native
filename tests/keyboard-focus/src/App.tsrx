import { Pressable, Text, TextInput, View } from '@bake-native/octane';
// Text fields and the soft keyboard (tests/e2e/scenarios/keyboard-focus/keyboard-focus.e2e.ts, every platform): the
// keyboard is up while a text field has focus and down otherwise, whichever way the field loses
// it: a tap on the button (which still acts), a tap on an area that takes no focus, the field
// unmounted by a screen change (Enter in the first field), the field hidden (Enter in the second
// field), or focus moved to the other field (the keyboard stays). The status line shows what the
// button and the fields did.
import { useState } from 'octane';

export function App() @{
  const [screen, setScreen] = useState('fields');
  const [deploys, setDeploys] = useState(0);
  const [second, setSecond] = useState('');
  const [secondHidden, setSecondHidden] = useState(false);
  @if (screen === 'fields') {
    <View class="page" testID="raw-page">
      <Text class="status" testID="status">{'Deploys ' + deploys + ' / second ' + (secondHidden ? 'hidden' : second || 'empty')}</Text>
      <TextInput class="field" testID="first" accessibilityLabel="Search services" placeholder="Search services"
        onKeyDown={(e) => { if (e.key === 'Enter') setScreen('next'); }} />
      <TextInput class="field" testID="second" accessibilityLabel="Second field" placeholder="Second field" value={second} style={{ display: secondHidden ? 'none' : 'flex' }}
        onChangeText={setSecond}
        onKeyDown={(e) => { if (e.key === 'Enter') setSecondHidden(true); }} />
      <Pressable class="tab" testID="deploys" onPress={() => setDeploys(deploys + 1)} accessibilityLabel="Deploys"><Text>Deploys</Text></Pressable>
      <View class="blank" testID="blank"><Text>Nothing to focus here</Text></View>
      <View testID="raw-bar" style={{ position: 'fixed', bottom: 0, left: 0, right: 0 }}>
        <TextInput class="field" accessibilityLabel="Raw message" />
      </View>
    </View>
  } @else {
    <View class="page">
      <Text class="status" testID="next">Next screen</Text>
      <Pressable class="tab" testID="back" onPress={() => setScreen('fields')} accessibilityLabel="Back"><Text>Back</Text></Pressable>
    </View>
  }
}
