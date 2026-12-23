import { Pressable, Text, View } from '@bake-native/octane';

// The same rows as Row.tsx, in Octane.
const ROWS = Array.from({ length: 80 }, (_, i) => i);
const say = (event, row) => console.log(`PROBE ${event} row=${row}`);

function Row(props) @{
  const row = props.row;
  <Pressable
    onPressIn={() => say('onPressIn', row)}
    onPressOut={() => say('onPressOut', row)}
    onPress={() => say('onPress', row)}
    style={({ pressed }) => ({
      height: 100,
      padding: 16,
      backgroundColor: pressed ? '#ff8800' : row % 2 ? '#dde6f5' : '#ffffff',
    })}
  >
    <Text>{`Octane row ${row}`}</Text>
  </Pressable>
}

export default function App() @{
  <View>
    @for (const row of ROWS; key row) {
      <Row row={row} />
    }
  </View>
}
