import { useState } from 'octane';

// The Android device scroll benchmark's list (tests/e2e/android-device-perf/run.ts scroll): ROWS
// rows with examples/bench's markup and buttons, kept out of examples/bench so the measured list
// can change without touching the bench bundle (its size budget, bake-bench's clicks).
const ROWS = 1000;
// VITE_BENCH_LIST=virtual: the same rows in a List (fixed 33 px rows), next to the plain list.
const VIRTUAL = import.meta.env.VITE_BENCH_LIST === 'virtual';
const ROW_H = 33;
const initial = Array.from({ length: ROWS }, (_, i) => ({ id: i, label: 'Row ' + i, value: i, on: false }));

export function App() @{
  const [rows, setRows, getRows] = useState(initial);
  const [ticks, setTicks] = useState(0);

  <>
    <style>
      .bench { display: flex; flex-direction: column; gap: 8px; padding: 12px; font-family: system-ui; }
      .bar { display: flex; flex-direction: row; gap: 8px; align-items: center; }
      .act { padding: 4px 10px; border-radius: 6px; background: #e8e8ee; border: 1px solid #c8c8d0; }
      .list { display: flex; flex-direction: column; border: 1px solid #ddd; border-radius: 8px; }
      .row { display: flex; flex-direction: row; justify-content: space-between; padding: 6px 10px; border-bottom: 1px solid #eee; }
      .row-on { background: #dfe9ff; }
      .label { font-weight: 500; }
      .value { color: #666; }
    </style>
    <view accessibilityRole="main" class="bench">
      <view class="bar">
        <pressable class="act" onPress={() => setTicks(ticks + 1)}>tick</pressable>
        <pressable class="act" onPress={() => setRows(getRows().map((r) => ({ ...r, value: r.value + 1 })))}>all</pressable>
        <pressable class="act" onPress={() => { const r = getRows(); setRows([r[r.length - 1], ...r.slice(0, -1)]); }}>rotate</pressable>
        <text>{'ticks ' + ticks}</text>
      </view>
      @if (VIRTUAL) {
        <view class="list">
          <list data={rows} itemHeight={ROW_H} renderItem={({ item: r }) => (
            <view class={r.on ? 'row row-on' : 'row'} style={{ height: ROW_H + 'px', boxSizing: 'border-box' }} onClick={() => setRows(getRows().map((x) => (x.id === r.id ? { ...x, on: !x.on } : x)))}>
              <text class="label">{r.label as string}</text>
              <text class="value">{String(r.value)}</text>
            </view>
          )} />
        </view>
      } @else {
        <view class="list">
          @for (const r of rows; key r.id) {
            <view class={r.on ? 'row row-on' : 'row'} onClick={() => setRows(getRows().map((x) => (x.id === r.id ? { ...x, on: !x.on } : x)))}>
              <text class="label">{r.label as string}</text>
              <text class="value">{String(r.value)}</text>
            </view>
          }
        </view>
      }
    </view>
  </>
}
