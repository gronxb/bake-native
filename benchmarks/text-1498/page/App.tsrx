import { BOX, FONT, rowsOf, type TextKind } from './rows.ts';

// The pages of #1498. build.sh puts this over examples/bench-scroll/src. VITE_BENCH_TEXT=price|wrapped|arabic|korean (rows.ts).
// All rows are in the first screen. A price has the fixed box of CoinList, every other text wraps and has no height.
const TEXT = import.meta.env.VITE_BENCH_TEXT as TextKind;
const PRICE = TEXT === 'price';
const rows = rowsOf(TEXT);

export function App() @{
  <>
    <style>
      .row { padding: 4px 12px; box-sizing: border-box; }
      .text { line-height: 20px; color: #111111; }
      .price { width: 104px; height: 20px; font-size: 16px; font-weight: 600; text-align: right; color: #111111; }
    </style>
    <view>
      @for (const r of rows; key r.id) {
        <view class="row">
          @if (PRICE) {
            <text class="price">{r.text as string}</text>
          } @else {
            <text class="text" style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{r.text as string}</text>
          }
        </view>
      }
    </view>
  </>
}
