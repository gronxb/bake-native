import { useEffect, useState } from 'octane';
import { BOX, FONT, REMOUNT, remountedText, ROW_HEIGHT, rowsOf, UPDATE, updatedText, type RemountKind, type TextKind } from './rows.ts';

// The variants of bench-scroll for #532. build.sh puts this over examples/bench-scroll/src.
// VITE_BENCH_TEXT=wrapped|fits|address: the rows' text (rows.ts).
// VITE_BENCH_LIST=virtual: the rows in a List, for scrolling. update: 100 rows whose texts change 60 times, for the text update.
// remount: label|wrapped, all on the screen, 60 times with new views and texts, for the first mount with its first drawing (#514).
// first|remount: 1,000 rows under a `:first-child` rule, 60 times new in a list that stays (#1176).
// VITE_BENCH_BLOCKS=1|2|3: how often it does these 60, with a rest between them.
// plain: all rows are in the first screen, for the first mount.
const TEXT = import.meta.env.VITE_BENCH_TEXT as TextKind;
const VIRTUAL = import.meta.env.VITE_BENCH_LIST === 'virtual';
const UPDATES = import.meta.env.VITE_BENCH_LIST === 'update';
// The lists below write their row height as a number: the build does not take an entry of a table. rows.test.ts compares the two.
const REMOUNTS = import.meta.env.VITE_BENCH_LIST === 'remount';
const KIND = import.meta.env.VITE_BENCH_TEXT as RemountKind;
const REMOUNT_TIMES = UPDATE.times * Number(import.meta.env.VITE_BENCH_BLOCKS);
const HEIGHT = ROW_HEIGHT[TEXT];
const rows = REMOUNTS ? [] : rowsOf(TEXT);
const places = REMOUNTS ? Array.from({ length: REMOUNT[KIND].rows }, (_, id) => id) : [];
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

function RemountedRows() @{
  const [time, setTime] = useState(0);
  useEffect(() => {
    let done = 0;
    let timer = setTimeout(function next() {
      setTime(++done);
      if (done < REMOUNT_TIMES) timer = setTimeout(next, done % UPDATE.times === 0 ? REMOUNT.restMs : UPDATE.everyMs);
    }, UPDATE.startMs);
    return () => clearTimeout(timer);
  }, []);

  <>
    <style>
      .columns { display: flex; flex-direction: row; flex-wrap: wrap; }
      .new { color: #111111; }
    </style>
    <view class="columns">
      @for (const id of places; key time * places.length + id) {
        <view style={{ width: REMOUNT[KIND].box + 'px', height: REMOUNT[KIND].height + 'px' }}>
          <text class="new" style={{ fontSize: REMOUNT.font + 'px', lineHeight: REMOUNT.lineHeight + 'px' }}>{remountedText(KIND, time, id) as string}</text>
        </view>
      }
    </view>
  </>
}

// The list stays and has its style, so each new row is a change of its children (`note_child_change` in bake-core).
function FirstRows() @{
  const [time, setTime] = useState(0);
  useEffect(() => {
    let done = 0;
    let timer = setTimeout(function next() {
      setTime(++done);
      if (done < REMOUNT_TIMES) timer = setTimeout(next, done % UPDATE.times === 0 ? REMOUNT.restMs : UPDATE.everyMs);
    }, UPDATE.startMs);
    return () => clearTimeout(timer);
  }, []);

  <>
    <style>
      .list { display: flex; flex-direction: column; }
      .row { height: 14px; flex-shrink: 0; }
      .row:first-child { background: #ffcc00; }
      .new { color: #111111; font-size: 10px; line-height: 14px; }
    </style>
    <view class="list">
      @for (const id of places; key time * places.length + id) {
        <view class="row">
          <text class="new">{remountedText('first', time, id) as string}</text>
        </view>
      }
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
    @if (REMOUNTS && KIND === 'first') {
      <FirstRows />
    } @else if (REMOUNTS) {
      <RemountedRows />
    } @else if (UPDATES) {
      <UpdatedRows />
    } @else if (VIRTUAL) {
      <view class="page">
        @if (TEXT === 'wrapped') {
          <list style={{ flex: 1 }} data={rows} itemHeight={96} renderItem={({ item: r }) => (
            <view class="row" style={{ height: HEIGHT + 'px' }}>
              <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{r.text as string}</text>
            </view>
          )} />
        } @else {
          <list style={{ flex: 1 }} data={rows} itemHeight={48} renderItem={({ item: r }) => (
            <view class="row" style={{ height: HEIGHT + 'px' }}>
              <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{r.text as string}</text>
            </view>
          )} />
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
