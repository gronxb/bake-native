import { Pressable, View } from '@bake-native/octane';
// The app's section switcher, kept in one component so it can be swapped for the system tab bar
// (`TabBar` from @bake-native/octane/ui) without touching the screens: same props, one line in App.tsrx.
//
//   <TabBar tabs={[{ id, label, systemImage }]} selected={id} onSelect={(id) => …} />
//
// Today it is a CSS underline tab bar at the top of the page: its indicator slides (a transform
// transition). `systemImage` (SF Symbol names) is what the native tab bar will show; unused here.

// The indicator's class per tab: whole literal strings (styles.css places .at-browse / .at-orders).
const THUMB = { shop: 'tab-thumb at-shop', browse: 'tab-thumb at-browse', orders: 'tab-thumb at-orders' };

export function TabBar(props) @{
  <View class="tabs" accessibilityRole="tablist" accessibilityLabel="Sections">
    <View class={THUMB[props.selected]}></View>
    @for (const t of props.tabs; key t.id) {
      <Pressable class={t.id === props.selected ? 'tab on' : 'tab'} accessibilityRole="tab" accessibilityState={{ selected: t.id === props.selected }} onPress={() => props.onSelect(t.id)}>
        {t.label as string}
      </Pressable>
    }
  </View>
}
