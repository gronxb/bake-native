import { Pressable, Text, View } from '@bake-native/react';
import { ScreenStack } from '@bake-native/react/screens';
import { useState } from 'react';

// A stack between a row above it and a bar below it. Both belong to the app, not to a screen, so an open screen must
// leave them alone: it covers the box of its stack.
const list = { key: 'list' };
const closed = [list];
const opened = [list, { key: 'detail' }];

export default function Beside({ onBack }: { onBack: () => void }) {
  const [screens, setScreens] = useState(closed);
  const [presses, setPresses] = useState(0);
  const close = () => setScreens(closed);
  return (
    <View className="beside">
      <View className="beside-row" testID="row-above">
        <Text className="small">Row above</Text>
      </View>
      <ScreenStack
        screens={screens}
        onDismiss={close}
        renderScreen={({ key }) =>
          key === 'detail' ? (
            <View className="beside-screen detail" testID="detail">
              <Text className="small">Detail screen</Text>
              <Pressable className="action" onPress={close}>
                Close detail
              </Pressable>
            </View>
          ) : (
            <View accessibilityRole="main" className="beside-screen">
              <Text className="small">List screen</Text>
              <Pressable className="action" onPress={() => setScreens(opened)}>
                Open detail
              </Pressable>
              <Pressable className="action" onPress={onBack}>
                Back to photos
              </Pressable>
            </View>
          )
        }
      />
      <Pressable className="beside-row" testID="bar-below" onPress={() => setPresses((n) => n + 1)}>
        <Text className="small">{`Bar pressed ${presses}`}</Text>
      </Pressable>
    </View>
  );
}
