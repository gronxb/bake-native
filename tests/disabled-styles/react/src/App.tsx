/** @jsxImportSource @bake-native/react */
import { Pressable, Switch, Text, View } from '@bake-native/react';
import { useState } from 'react';

export default function App() {
  const [disabled, setDisabled] = useState(true);
  const [sound, setSound] = useState(false);
  return (
    <View className="page">
      <View className="unit" testID="unit" />
      <Pressable className="toggle" onPress={() => setDisabled(!disabled)}>
        <Text>Switch Save</Text>
      </Pressable>
      <Pressable className="toggle" onPress={() => setSound(!sound)}>
        <Text>Switch sound</Text>
      </Pressable>
      <Text testID="state">{`Save ${disabled ? 'off' : 'on'}, sound ${sound ? 'on' : 'off'}`}</Text>
      <Pressable className="save" testID="save" accessibilityLabel="Save" disabled={disabled} onPress={() => {}}>
        <View className="mark" testID="mark" />
      </Pressable>
      <View className="after" testID="after" />
      <View className="plain" testID="plain" />
      <View className="switch-row">
        <Switch className="sound" accessibilityLabel="Sound" value={sound} onValueChange={setSound} />
        <View className="on" testID="on" />
      </View>
    </View>
  );
}
