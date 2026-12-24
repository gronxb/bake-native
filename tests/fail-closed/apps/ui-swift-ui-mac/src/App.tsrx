// expect: ui-swift-ui-target
// target: mac
// The desktop host of macOS has no SwiftUI: a component left in its bundle is an error at its line.
import { Host, VStack, Text } from '@bake-native/octane/ui/swift-ui';

export function App() @{
  <Host matchContents>
    <VStack spacing={8}>
      <Text>Hello</Text>
    </VStack>
  </Host>
}
