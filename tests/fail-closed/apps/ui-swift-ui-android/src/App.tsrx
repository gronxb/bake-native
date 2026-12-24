// expect: ui-swift-ui-target
// target: android
// SwiftUI is drawn only on iOS: @bake-native/octane/ui/swift-ui left in an Android bundle is one
// error at the import (instead of drawing nothing), naming @bake-native/octane/ui and BAKE_TARGET branches.
import { Host, VStack, Text } from '@bake-native/octane/ui/swift-ui';

export function App() @{
  <Host matchContents>
    <VStack spacing={8}>
      <Text>Hello</Text>
    </VStack>
  </Host>
}
