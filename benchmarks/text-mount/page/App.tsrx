import { BOX, FONT, ROW_HEIGHT, rowsOf, type TextKind } from './rows.ts';

// The variants of bench-scroll for #532. build.sh puts this over examples/bench-scroll/src.
// VITE_BENCH_TEXT=wrapped|fits|address: the rows' text (rows.ts).
// VITE_BENCH_LIST=virtual: the rows in a List, for scrolling. Without it all rows are in the first screen, for the first mount.
const TEXT = import.meta.env.VITE_BENCH_TEXT as TextKind;
const VIRTUAL = import.meta.env.VITE_BENCH_LIST === 'virtual';
const HEIGHT = ROW_HEIGHT[TEXT];
const rows = rowsOf(TEXT);
const textClass = TEXT === 'wrapped' ? 'text' : 'text cut';

export function App() @{
  <>
    <style>
      .page { width: 100%; height: 100vh; background: #ffffff; }
      .row { padding: 4px 12px; box-sizing: border-box; }
      .text { line-height: 20px; color: #111111; }
      .cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }
    </style>
    @if (VIRTUAL) {
      <view class="page">
        <list style={{ flex: 1 }} data={rows} itemHeight={HEIGHT} renderItem={({ item: r }) => (
          <view class="row" style={{ height: HEIGHT + 'px' }}>
            <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{r.text as string}</text>
          </view>
        )} />
      </view>
    } @else {
      <view>
        @for (const r of rows; key r.id) {
          <view class="row" style={{ height: HEIGHT + 'px' }}>
            <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{r.text as string}</text>
          </view>
        }
      </view>
    }
  </>
}
