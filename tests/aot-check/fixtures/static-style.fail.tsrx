// Rule 5 (aot-static-style): class strings built from data, style objects whose keys are only
// known at runtime, style text assembled at runtime.
// expect: aot-static-style 12 15 16 17 18 19 20 21
import { useState } from 'octane';
import { View } from '@bake-native/octane';
const CARDS = [{ id: 'a', w: 10 }, { id: 'b', w: 20 }];

export function App(props: { kind: string; extra: Record<string, string> }) @{
  const [tab, setTab] = useState('home');
  const side = tab === 'home' ? 'left' : 'right';
  <View class="screen">
    <View class={'thumb at-' + tab} />
    @for (const c of CARDS; key c.id) {
      <View class="row">
        <View class={`card card-${c.id}`} />
        <View class={['tile', props.kind].join(' ')} />
        <View class={tab === 'home' ? 'chip chip-' + props.kind : 'chip'} />
        <svg style={{ ...props.extra, width: c.w + 'px' }} />
        <svg style={{ [side]: '4px' }} />
        <svg style={'width:' + c.w + 'px'} />
        <svg style={`height: ${c.w}px`} />
      </View>
    }
  </View>
}
