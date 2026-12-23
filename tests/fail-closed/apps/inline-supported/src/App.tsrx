// expect: (none)
// Nested Text supports typography and box styles without inline-block layout.

import { Text, TextInput, View } from '@bake-native/octane';
export function App() @{
  <>
    <Text class="intro">Hello <Text class="badge">new</Text> world, <Text class="big">bigger</Text> and <Text class="low">2</Text>.{'\n'}Second line <Text class="pad">padded</Text></Text>
    <View><Text>Name</Text><TextInput value="x" /></View>
    <View><Text class="badge">alone</Text></View>
    <style>
      .intro { text-align: center; line-height: 24px; }
      .badge { padding: 2px 6px; background-color: #eef; }
      .big { font-size: 24px; }
      .low { font-size: 12px; }
      .pad { padding: 0 4px; border: 1px solid #000; background-color: #ffe; }
    </style>
  </>
}
