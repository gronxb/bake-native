import { List, ScrollView, View } from '@bake-native/octane';
import { useState } from 'octane';

// The page of `pull-refresh-cases.ts` in core.
export function App({ scroller, first, ready }) @{
  const [state, set] = useState(first);
  ready(set);

  <>
    <View accessibilityLabel={'note ' + state.note} />
    @if (!state.gone) {
      @if (scroller === 'List') {
        <List
          data={[1, 2]}
          itemHeight={20}
          renderItem={() => <View />}
          refreshing={state.refreshing}
          onRefresh={state.onRefresh}
          style={{ height: 100 }}
        />
      } @else {
        <ScrollView
          horizontal={scroller === 'horizontal'}
          refreshing={state.refreshing}
          onRefresh={state.onRefresh}
          style={{ height: 100 }}
        />
      }
    }
  </>
}
