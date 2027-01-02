// expect: (none)
// The side of a style choice for another platform is not checked, also in a style object.
import { Platform, Text, View } from '@bake-native/octane';

const WEB = import.meta.env.BAKE_TARGET === 'web';
const styles = {
  byOs: Platform.OS === 'web' ? { userSelect: 'none' } : {},
  byTarget: { width: 1, ...(WEB && { userSelect: 'none' }) },
};

export function App() @{
  <View style={{ height: 40 }}>
    <View style={styles.byOs} />
    <View style={{ height: 8, ...styles.byTarget }} />
    <Text>Styles</Text>
  </View>
}
