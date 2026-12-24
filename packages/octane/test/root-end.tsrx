import { List, Modal, View } from '@bake-native/octane';
import { useEffect, useLayoutEffect, useState } from 'octane';

// The page of `root-end-page.ts` in core.
function Item({ item, page }) @{
  useLayoutEffect(() => (item.hook === 'layout' ? page.start(item) : undefined), [item.version]);
  useEffect(() => (item.hook === 'effect' ? page.start(item) : undefined), [item.version]);
  <View />
}

function Page({ items, page }) @{
  const [, setTurn] = useState(0);
  page.redraw = () => setTurn((turn) => turn + 1);
  page.rendered();
  const at = (place) => items.filter((item) => item.place === place);
  <View>
    @for (const item of at('view'); key item.id) { <Item item={item} page={page} /> }
    <Modal visible={true}>
      @for (const item of at('modal'); key item.id) { <Item item={item} page={page} /> }
    </Modal>
    <List
      data={[...at('row'), ...page.below]}
      itemHeight={40}
      initialCount={8}
      style={{ height: 320 }}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => item.place ? <Item item={item} page={page} /> : null}
    />
  </View>
}

export function App({ shown, items, page }) @{
  @if (shown) { <Page items={items} page={page} /> }
}
