import { Text, View } from '@bake-native/octane';
// Shown when measuring fails (an old host core without __bakeMeasureText, for one).

export function Notice(props) @{
  <View class="notice">
    <Text class="notice-title">Text can't be measured here</Text>
    <Text class="notice-body">{props.message + ' Rebuild the host with a core that has @bake-native/octane, then reopen this tab.'}</Text>
  </View>
}
