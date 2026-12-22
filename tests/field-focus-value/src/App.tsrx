import { Pressable, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';

// A text field focused as it opens shows the value it was given (tests/e2e/scenarios/field-focus-value),
// as in Chromium: a panel opens with a controlled field and focuses it, as a dialog with an
// autofocused input does (shadcn/ui's Dialog and Sheet).
export function App() @{
  const [name, setName] = useState('Pedro Duarte');
  const [open, setOpen] = useState(false);

  <>
    <View class="page">
      <Pressable class="btn" testID="edit-name" onPress={() => setOpen(true)} accessibilityLabel="Edit name"><Text>Edit name</Text></Pressable>
      <Text>{'Name: ' + name}</Text>
    </View>
    @if (open) {
      <View class="panel" accessibilityRole="dialog" accessibilityLabel="Edit name">
        <TextInput class="field" nativeID="name-field" accessibilityLabel="Name" value={name} testID="name-field" autoFocus={true} onChangeText={setName} />
        <Pressable class="btn" testID="done" onPress={() => setOpen(false)} accessibilityLabel="Done"><Text>Done</Text></Pressable>
      </View>
    }
  </>
}
