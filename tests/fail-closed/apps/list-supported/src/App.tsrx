// expect: (none)
// List v0.1: a List of rows of one fixed height (a build-time constant) in the page
// scroll builds clean.
import { List, View } from '@bake-native/octane';

const ROW = 40;
const items = Array.from({ length: 10000 }, (_, i) => 'Row ' + i);

function Row(props) @{
  <View class="row">{props.label as string}</View>
}

export function App() @{
  <>
    <style>
      .row { height: 40px; box-sizing: border-box; padding: 0 12px; }
    </style>
    <View>
      <List data={items} itemHeight={ROW + 8} overscan={1} renderItem={({ item: s }) => <Row label={s} />} />
    </View>
  </>
}
