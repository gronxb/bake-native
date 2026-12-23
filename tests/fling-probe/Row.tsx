import { Pressable, Text } from '@bake-native/react';

export const ROWS = Array.from({ length: 80 }, (_, i) => i);
export const ROW_HEIGHT = 100;

const say = (event: string, row: number) => console.log(`PROBE ${event} row=${row}`);

/** 80 of these are 8000 px, the height of the root in the app's own ScrollView. */
export function Row({ row }: { row: number }) {
  return (
    <Pressable
      onPressIn={() => say('onPressIn', row)}
      onPressOut={() => say('onPressOut', row)}
      onPress={() => say('onPress', row)}
      style={({ pressed }) => ({
        height: ROW_HEIGHT,
        padding: 16,
        backgroundColor: pressed ? '#ff8800' : row % 2 ? '#dde6f5' : '#ffffff',
      })}
    >
      <Text>{`Row ${row}`}</Text>
    </Pressable>
  );
}
