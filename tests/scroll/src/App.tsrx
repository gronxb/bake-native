import { List, ScrollView, Text, View } from '@bake-native/octane';

const rows = Array.from({ length: 32 }, (_, index) => ({ id: String(index + 1) }));

function Row(props) @{
  <View class="row"><Text class="line">{props.item.id as string}</Text></View>
}

export function App() @{
  <View class="probe">
    <View class="lead" />
    <Text class="heading">Scale reference / 13.12 px</Text>
    <Text class="caption">ScrollView</Text>
    <ScrollView testID="inner" style={{ height: 96, flexGrow: 0, flexShrink: 0 }}>
      @for (const row of rows; key row.id) {
        <Row item={row} />
      }
    </ScrollView>
    <Text class="caption">List / middle of row</Text>
    <List data={rows} itemHeight={32} style={{ height: 96, flexShrink: 0 }}
      renderItem={({ item }) => <Row item={item} />} />
    <Text class="caption">List / pinned to end</Text>
    <List data={rows} itemHeight={32} stickyToBottom style={{ height: 96, flexShrink: 0 }}
      renderItem={({ item }) => <Row item={item} />} />
    <View class="tail" />
  </View>
}
