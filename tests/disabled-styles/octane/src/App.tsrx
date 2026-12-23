import { Pressable, Switch, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// The Octane version of ../../react/src/App.tsx.
export function App() @{
  const [disabled, setDisabled] = useState(true);
  const [sound, setSound] = useState(false);

  <View class="page">
    <View class="unit" testID="unit" />
    <Pressable class="toggle" onPress={() => setDisabled(!disabled)}><Text>Switch Save</Text></Pressable>
    <Pressable class="toggle" onPress={() => setSound(!sound)}><Text>Switch sound</Text></Pressable>
    <Text testID="state">{'Save ' + (disabled ? 'off' : 'on') + ', sound ' + (sound ? 'on' : 'off')}</Text>
    <Pressable class="save" testID="save" accessibilityLabel="Save" disabled={disabled} onPress={() => {}}>
      <View class="mark" testID="mark" />
    </Pressable>
    <View class="after" testID="after" />
    <View class="plain" testID="plain" />
    <View class="switch-row">
      <Switch class="sound" accessibilityLabel="Sound" value={sound} onValueChange={setSound} />
      <View class="on" testID="on" />
    </View>
  </View>
}
