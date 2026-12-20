// expect: (none)
// target: windows
// @bake-native/octane/ui's Header without its TabBar builds for Windows: the platform tab bar
// (ui/native-tab-bar.tsrx, no side effects) is not bundled when the page does not render it.
import { Header } from '@bake-native/octane/ui';
import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Header title="Inbox" />
    <Text>{'Page'}</Text>
  </>
}
