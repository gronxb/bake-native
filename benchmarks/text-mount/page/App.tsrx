import { useEffect, useState } from 'octane';
import { BOX, FONT, ROW_HEIGHT, rowsOf, UPDATE, updatedText, type TextKind } from './rows.ts';

// The variants of bench-scroll for #532. build.sh puts this over examples/bench-scroll/src.
// VITE_BENCH_TEXT=wrapped|fits|address: the rows' text (rows.ts).
// VITE_BENCH_LIST=virtual: the rows in a List, for scrolling. update: 100 rows whose texts change 60 times, for the text update.
// plain: all rows are in the first screen, for the first mount.
const TEXT = import.meta.env.VITE_BENCH_TEXT as TextKind;
const VIRTUAL = import.meta.env.VITE_BENCH_LIST === 'virtual';
const UPDATES = import.meta.env.VITE_BENCH_LIST === 'update';
// The lists below write their row height as a number: the build does not take an entry of a table. rows.test.ts compares the two.
const HEIGHT = ROW_HEIGHT[TEXT];
const rows = rowsOf(TEXT);
// `.page` leaves room for the 8px margin of body. With 100vh the page was taller than its root: it scrolled by 8 px and took the first swipe.
const textClass = TEXT === 'wrapped' ? 'text' : 'text cut';

// A style belongs to its own component: the rules of App do not reach these rows.
function UpdatedRows() @{
  const [time, setTime] = useState(0);
  useEffect(() => {
    let done = 0;
    let timer = setTimeout(function next() {
      setTime(++done);
      if (done < UPDATE.times) timer = setTimeout(next, UPDATE.everyMs);
    }, UPDATE.startMs);
    return () => clearTimeout(timer);
  }, []);

  <>
    <style>
      .row { padding: 4px 12px; box-sizing: border-box; }
      .text { line-height: 20px; color: #111111; }
    </style>
    <view>
      @for (const r of rows.slice(0, UPDATE.rows); key r.id) {
        <view class="row" style={{ height: HEIGHT + 'px' }}>
          <text class="text" style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{updatedText(time, r.id) as string}</text>
        </view>
      }
    </view>
  </>
}

// The same for a row of a List: the rules of App do not reach the markup in a renderItem. classes.mjs stops the build when they miss.
function ListRow(props: { text: string }) @{
  <>
    <style>
      .row { padding: 4px 12px; box-sizing: border-box; }
      .text { line-height: 20px; color: #111111; }
      .cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }
    </style>
    <view class="row" style={{ height: HEIGHT + 'px' }}>
      <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{props.text as string}</text>
    </view>
  </>
}

export function App() @{
  <>
    <style>
      .page { width: 100%; height: 90vh; background: #ffffff; }
      .row { padding: 4px 12px; box-sizing: border-box; }
      .text { line-height: 20px; color: #111111; }
      .cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }
    </style>
    @if (UPDATES) {
      <UpdatedRows />
    } @else if (VIRTUAL) {
      <view class="page">
        @if (TEXT === 'wrapped') {
          <list style={{ flex: 1 }} data={rows} itemHeight={96} renderItem={({ item: r }) => <ListRow text={r.text} />} />
        } @else {
          <list style={{ flex: 1 }} data={rows} itemHeight={48} renderItem={({ item: r }) => <ListRow text={r.text} />} />
        }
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
