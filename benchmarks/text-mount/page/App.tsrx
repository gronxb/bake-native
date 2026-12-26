import { useEffect, useState } from 'octane';
import {
  BOX, FONT, keptText, piecesOf, REMOUNT, remountedText, ROW_HEIGHT, rowsOf, UPDATE, updatedText, type RemountKind, type TextKind,
} from './rows.ts';

// The variants of bench-scroll for #532. build.sh puts this over examples/bench-scroll/src.
// VITE_BENCH_TEXT=wrapped|fits|address: the rows' text (rows.ts). pieces: that of wrapped as two texts of one style in a text.
// styles: the second one has another color. clamped: styles with a line clamp that cuts nothing.
// kerned, repeated: two colors that change inside a word, for the kerning over a color (rules-kerning.md).
// VITE_BENCH_LIST=virtual: the rows in a List, for scrolling. update: 100 rows whose texts change 60 times, for the text update.
// keep: the same, but only the number at the start of each text changes, so that no piece moves.
// remount: label|wrapped, all on the screen, 60 times with new views and texts, for the first mount with its first drawing (#514).
// VITE_BENCH_BLOCKS=1|2|3: how often it does these 60, with a rest between them.
// plain: all rows are in the first screen, for the first mount.
const TEXT = import.meta.env.VITE_BENCH_TEXT as TextKind;
const VIRTUAL = import.meta.env.VITE_BENCH_LIST === 'virtual';
const KEEP = import.meta.env.VITE_BENCH_LIST === 'keep';
const UPDATES = KEEP || import.meta.env.VITE_BENCH_LIST === 'update';
// The lists below write their row height as a number: the build does not take an entry of a table. rows.test.ts compares the two.
const REMOUNTS = import.meta.env.VITE_BENCH_LIST === 'remount';
const KIND = import.meta.env.VITE_BENCH_TEXT as RemountKind;
const REMOUNT_TIMES = UPDATE.times * Number(import.meta.env.VITE_BENCH_BLOCKS);
const HEIGHT = ROW_HEIGHT[TEXT];
const rows = REMOUNTS ? [] : rowsOf(TEXT);
const places = REMOUNTS ? Array.from({ length: REMOUNT[KIND].rows }, (_, id) => id) : [];
// `.page` leaves room for the 8px margin of body. With 100vh the page was taller than its root: it scrolled by 8 px and took the first swipe.
const IN_PIECES = TEXT === 'pieces' || TEXT === 'styles' || TEXT === 'clamped' || TEXT === 'kerned' || TEXT === 'repeated';
const textClass = TEXT === 'fits' || TEXT === 'address' ? 'text cut' : TEXT === 'clamped' ? 'text clamp' : 'text';
const secondClass = TEXT === 'pieces' ? 'same' : 'other';

// A style belongs to its own component: the rules of App reach neither these texts nor the rows of the update page.
function RowText(props: { text: string }) @{
  const [first, second] = piecesOf(props.text, TEXT);

  <>
    <style>
      .text { line-height: 20px; color: #111111; }
      .same { color: #111111; }
      .other { color: #0a5c36; }
      .clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
      .cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }
    </style>
    @if (IN_PIECES) {
      <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>
        <text class="same">{first as string}</text>
        <text class={secondClass}>{second as string}</text>
      </text>
    } @else {
      <text class={textClass} style={{ width: BOX + 'px', fontSize: FONT + 'px' }}>{props.text as string}</text>
    }
  </>
}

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
    </style>
    <view>
      @for (const r of rows.slice(0, UPDATE.rows); key r.id) {
        <view class="row" style={{ height: HEIGHT + 'px' }}>
          <RowText text={KEEP ? keptText(time, r.id) : updatedText(time, r.id, TEXT)} />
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

export function App() @{
  <>
    <style>
      .page { width: 100%; height: 90vh; background: #ffffff; }
      .row { padding: 4px 12px; box-sizing: border-box; }
    </style>
    @if (REMOUNTS) {
      <RemountedRows />
    } @else if (UPDATES) {
      <UpdatedRows />
    } @else if (VIRTUAL) {
      <view class="page">
        @if (TEXT !== 'fits' && TEXT !== 'address') {
          <list style={{ flex: 1 }} data={rows} itemHeight={96} renderItem={({ item: r }) => (
            <view class="row" style={{ height: HEIGHT + 'px' }}>
              <RowText text={r.text} />
            </view>
          )} />
        } @else {
          <list style={{ flex: 1 }} data={rows} itemHeight={48} renderItem={({ item: r }) => (
            <view class="row" style={{ height: HEIGHT + 'px' }}>
              <RowText text={r.text} />
            </view>
          )} />
        }
      </view>
    } @else {
      <view>
        @for (const r of rows; key r.id) {
          <view class="row" style={{ height: HEIGHT + 'px' }}>
            <RowText text={r.text} />
          </view>
        }
      </view>
    }
  </>
}
