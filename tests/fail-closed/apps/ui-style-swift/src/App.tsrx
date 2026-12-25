// expect: ui-style
// target: ios
// On iOS a Host's tree is SwiftUI: `style` below the Host takes only the keys SwiftUI
// draws (padding, size, opacity, background, corner radius; lengths in px).
import { Host, Column, Text } from '@bake-native/octane/ui';

export function App() @{
  <Host style={{ padding: '16px', boxShadow: '0 1px 2px black' }}>
    <Column spacing={8} style={{ padding: '8px 12px', margin: 4 }}>
      <Text style={{ maxWidth: '300px' }}>Fits</Text>
      <Text style={{ width: '50%' }}>Half</Text>
    </Column>
  </Host>
}
