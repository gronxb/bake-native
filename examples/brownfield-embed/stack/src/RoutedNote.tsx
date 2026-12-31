import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { usePreventDismiss, useRouter } from '@bake-native/react-router';
import { useState } from 'react';

// The same question as in Notes.tsx, for a screen that the router keeps.
export default function RoutedNote() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  usePreventDismiss(text !== '', () => setAsking(true));
  return (
    <View accessibilityRole="main" className="page">
      <TextInput className="field" accessibilityLabel="Routed note" value={text} onChangeText={setText} />
      {asking && (
        <View className="question">
          <Text className="small">Discard the text?</Text>
          <Pressable className="action" onPress={() => setAsking(false)}>
            Keep
          </Pressable>
          <Pressable className="action" onPress={() => router.back()}>
            Discard
          </Pressable>
        </View>
      )}
    </View>
  );
}
