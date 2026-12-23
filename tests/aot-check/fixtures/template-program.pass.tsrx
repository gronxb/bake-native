// Rule 4 (aot-template-program), passing: the fixed form of each failing case, plus rows the
// compiler's compile-time predicate (isTemplateProgramForHost) rejects but the runtime still mounts
// as one `mount-template-run` (inline arrow handlers, calls, casts, style objects, class ternaries).
// The oracle test checks every case here mounts as one run. Every row is made of built-in
// views: a `View` or `Text` that only passes its props on is the host element it renders.
// expect: (none)
import { useState } from 'octane';
import { Text, View } from '@bake-native/octane';

const ROWS = [
  { id: 1, label: 'a', on: true, n: 10 },
  { id: 2, label: 'b', on: false, n: 20 },
  { id: 3, label: 'c', on: true, n: 30 },
  { id: 4, label: 'd', on: false, n: 40 },
];
const noop = () => {};

function Plain(props: { t: string }) @{
  <View class="tag"><Text>{props.t}</Text></View>
}

function Pick(props: { t: string; onPick?: () => void }) @{
  <View class="tag" onClick={props.onPick ?? noop}><Text>{props.t}</Text></View>
}

export function App() @{
  const [sel, setSel] = useState(0);
  const pick = () => setSel(sel + 1);
  <View class="cases">
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row" onClick={() => setSel(r.id)}><Text onClick={() => setSel(-r.id)}>{r.label}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class={r.on ? 'row row-on' : 'row'} style={{ width: r.n + 'px' }}><Text>{String(r.n)}</Text><Text>{r.label as string}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <Plain t={r.label} />
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <Pick t={r.label} onPick={pick} />
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <Pick t={r.label} />
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row" onClick={r.on ? pick : noop}><Text>{r.on ? 'on' : ''}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS.filter((x) => x.n > 0); key `k${r.id}`) {
        <View class="row"><Text>id {r.id}: {r.label}</Text></View>
      } @empty {
        <View>none</View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class={r.on ? 'row row-on' : 'row'} nativeID={'row-' + r.id}><Text class="label" testID="label">{r.label}</Text><View class="bar" style={{ width: r.n + 'px' }} /></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row" onClick={pick}><Text accessibilityLabel={r.label}>{String(r.n)}</Text></View>
      }
    </View>
  </View>
}
