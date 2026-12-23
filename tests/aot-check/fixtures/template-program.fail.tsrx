// Rule 4 (aot-template-program): each `@for` below sits in its own `<View class="case">`; the oracle
// test builds this file for a native target and checks that every case the checker reports mounts
// its rows without one `mount-template-run` (and that every unreported case does).
// expect: aot-template-program 29 37 42 47 52 57 62 67 72 77 82
import { useState } from 'octane';
import { Text, View } from '@bake-native/octane';
const ROWS = [
  { id: 1, label: 'a', on: true, kids: [1, 2] },
  { id: 2, label: 'b', on: false, kids: [3] },
  { id: 3, label: 'c', on: true, kids: [4] },
  { id: 4, label: 'd', on: false, kids: [5] },
];
const WEB = import.meta.env.BAKE_TARGET === 'web';

function Plain(props: { t: string }) @{
  <View class="tag"><Text>{props.t}</Text></View>
}

function Pick(props: { t: string; onPick?: () => void }) @{
  <View class="tag" onClick={props.onPick}><Text>{props.t}</Text></View>
}

export function App() @{
  const [sel, setSel] = useState(0);
  const pick = () => setSel(sel + 1);
  <View class="cases">
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <>
          <View class="row">{r.label}</View>
          <View class="row-2">{r.label}</View>
        </>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row">@if (r.on) { <Text>on</Text> }<Text>{r.label}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row"><Plain t={r.label} /></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row"><svg ref={(e) => e} viewBox="0 0 1 1" /></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <svg class="row" onPress={pick} onClick={() => setSel(r.id)} viewBox="0 0 1 1" />
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row" onClick={r.on ? pick : undefined}><Text>{r.label}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <Pick t={r.label} />
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row"><Text>{r.on && 'on'}</Text></View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row">@switch (r.id) { @case 1: { <Text>one</Text> } @default: { <Text>other</Text> } }</View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row">@for (const k of r.kids; key k) { <Text>{k}</Text> }</View>
      }
    </View>
    <View class="case">
      @for (const r of ROWS; key r.id) {
        <View class="row">@if (WEB) { <Text role="link">{r.label}</Text> } @else { <Text>{r.label}</Text> }</View>
      }
    </View>
  </View>
}
