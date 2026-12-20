import { Text, View } from '@bake-native/react';
import { Host, Text as SwiftText } from '@bake-native/react/ui/swift-ui';

// SwiftUI is iOS and macOS only: the Android, Windows and web bundles must not see this file.
export function Screen() {
  return (
    <View>
      <Text>platform-file[ios]</Text>
      <Host matchContents>
        <SwiftText>SwiftUI</SwiftText>
      </Host>
    </View>
  );
}
