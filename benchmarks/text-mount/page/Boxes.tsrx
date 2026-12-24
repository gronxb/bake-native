import { useEffect, useState } from 'octane';
import { BOX, BOXES, colorAt, PAGE, PARAGRAPHS, stepText } from './boxes.ts';
import { UPDATE } from './rows.ts';

// The pages for #1017. build.sh puts this over examples/bench-scroll/src/App.tsrx.
// VITE_BENCH_TEXT=boxes: 1,000 views with a background. spans: 200 boxes in text with a background.
// VITE_BENCH_LIST=plain: the first mount. update: the background of all of them changes 60 times. It is one variable of
// the page, so that the script does little and the host's work is most of the time.
const SPANS_ONLY = import.meta.env.VITE_BENCH_TEXT === 'spans';
const UPDATES = import.meta.env.VITE_BENCH_LIST === 'update';
const boxes = Array.from({ length: BOXES }, (_, id) => id);
const paragraphs = Array.from({ length: PARAGRAPHS }, (_, id) => id);

function Boxes() @{
  <view class="boxes" style={{ width: PAGE + 'px' }}>
    @for (const id of boxes; key id) {
      <view class="box" style={{ width: BOX.width + 'px', height: BOX.height + 'px', margin: BOX.gap + 'px' }} />
    }
  </view>
}

function Spans() @{
  <view style={{ width: PAGE + 'px' }}>
    @for (const id of paragraphs; key id) {
      <text class="line"><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text><text class="span">ab</text></text>
    }
  </view>
}

export function App() @{
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (!UPDATES) return undefined;
    let done = 0;
    let timer = setTimeout(function next() {
      setTime(++done);
      if (done < UPDATE.times) timer = setTimeout(next, UPDATE.everyMs);
    }, UPDATE.startMs);
    return () => clearTimeout(timer);
  }, []);

  <>
    <style>
      .page { background: #ffffff; }
      .step { font-size: 14px; line-height: 20px; color: #111111; }
      .boxes { flex-direction: row; flex-wrap: wrap; }
      .box { background-color: var(--c); }
      .line { font-size: 14px; line-height: 20px; color: #111111; }
      .span { padding: 0 4px; background-color: var(--c); }
    </style>
    <view class="page" style={{ '--c': colorAt(time) }}>
      <text class="step">{stepText(time) as string}</text>
      @if (SPANS_ONLY) {
        <Spans />
      } @else {
        <Boxes />
      }
    </view>
  </>
}
