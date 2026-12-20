import { Text, View } from '@bake-native/react';
// Shown when measuring fails (an old host core without __bakeMeasureText, for one).
export function Notice({ message }: { message: string }) {
  return (
    <View className="notice">
      <Text className="notice-title">Text can't be measured here</Text>
      <Text className="notice-body">
        {message + ' Rebuild the host with a core that has @bake-native/react, then reopen this tab.'}
      </Text>
    </View>
  );
}
