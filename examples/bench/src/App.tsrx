import { useState } from 'octane';

// Runtime stress: ROWS rows. Clickables, in pre-order (bake-bench clicks them by index):
//   0 "tick"   one counter text changes (smallest update)
//   1 "all"    every row's value changes (largest update, no structure change)
//   2 "rotate" moves the last row to the front (keyed move)
//   3..        row k toggles its own selected state (one class change deep in the list)
const ROWS = 1000;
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
      <view class="list">
        @for (const r of rows; key r.id) {
          <view class={r.on ? 'row row-on' : 'row'} onClick={() => setRows(getRows().map((x) => (x.id === r.id ? { ...x, on: !x.on } : x)))}>
            <text class="label">{r.label as string}</text>
            <text class="value">{String(r.value)}</text>
          </view>
        }
      </view>
    </view>
  </>
}
