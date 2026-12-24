// expect: (none)
// target: mac
// The way out on other targets: render the SwiftUI screen only in a template branch on
// BAKE_TARGET. The branch is dead in the macOS bundle, so no SwiftUI component is rendered
// there, and the Universal component takes its place.
import { Host, Toggle } from '@bake-native/octane/ui/swift-ui';
import { Switch } from '@bake-native/octane/ui';

const IOS = import.meta.env.BAKE_TARGET === 'ios';

export function App() @{
  @if (IOS) {
    <Host matchContents>
      <Toggle label="On" isOn onIsOnChange={() => {}} />
    </Host>
  } @else {
    <Switch label="On" value onValueChange={() => {}} />
  }
}
