import { ScrollView, Text, View } from '@bake-native/react';
import { useState, useEffect, useRef } from 'react';
import { Notice } from './Notice';
import { useRect } from './use-rect';
import { ChatModel, messageSource, COUNT } from '../../src/chat-model.js';
import { LINE_HEIGHT, PAD_X, PAD_Y } from '../../src/bubbles-model.js';

const POOL = 96;
const OVERSCAN = 900;
/** The first render prepares only the messages of the first screen (rows plus overscan); the
 *  rest follow in slices of SLICE_MS. */
const FIRST_SCREEN = 64;
const SLICE_MS = 8;

/** A bubble's widest content: 78% of the chat column (at most 560 px), less its padding. */
const contentWidth = (w: number) => Math.floor(Math.min(w - 32, 560) * 0.78) - PAD_X * 2;

type Check = (slot: number, i: number, lines: number, height: number) => void;

// The React version of examples/pretext's Chat.tsrx: 10,000 messages, every one shrink-wrapped,
// every height exact before it is drawn. The scroll container is as tall as the prefix sum of the
// heights; only the rows near the viewport exist, in POOL slots that are rebound (not recreated)
// as you scroll.
export function Chat() {
  const model = useRef<any>(null);
  const view = useRef({ y: 0, h: 0, w: 0 });
  const [, setTick] = useState(0);
  const [error, setError] = useState('');
  const bad = useRef(new Map<number, { i: number; bad: boolean }>());
  const firstAt = useRef(0);
  const startAt = useRef(0);

  const redraw = () => setTick((t) => t + 1);

  // The model and its first screen of messages are made in the first render, so the tab's first
  // commit has the first rows. The rest are prepared in slices after it.
  if (model.current === null && !error) {
    startAt.current = performance.now();
    const m = new ChatModel({ count: COUNT, next: messageSource().next });
    try {
      m.prepareSome(SLICE_MS, FIRST_SCREEN);
      model.current = m;
      firstAt.current = performance.now() - startAt.current;
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
  }

  useEffect(() => {
    const m = model.current;
    if (!m) return undefined;
    let alive = true;
    const step = () => {
      if (!alive) return;
      try {
        m.prepareSome(SLICE_MS);
      } catch (e: any) {
        setError(String(e?.message ?? e));
        return;
      }
      redraw();
      if (!m.done) setTimeout(step, 0);
    };
    if (!m.done) setTimeout(step, 0);
    return () => {
      alive = false;
    };
  }, []);

  const m = model.current;
  const v = view.current;
  const rows = [];
  if (m && v.w > 0) {
    const first = m.indexAt(Math.max(0, v.y - OVERSCAN));
    const last = Math.min(m.count, m.indexAt(v.y + v.h + OVERSCAN) + 1, first + POOL);
    for (let i = first; i < last; i++) {
      const msg = m.messages[i];
      rows.push({ slot: i % POOL, i, msg, top: m.offsets[i], width: m.tightWidth(i), lines: m.lines[i] });
    }
  }

  const scroller = useRect((r) => {
    view.current.h = r.height;
    view.current.w = r.width;
    const mm = model.current;
    if (mm) mm.relayout(contentWidth(r.width));
    redraw();
  });

  // Pretext's height against the engine's wrap of the same bubble, per slot: only the rows on
  // screen count. One function for every render: rows get only primitive props and this.
  const checkRef = useRef<Check | null>(null);
  const check = (checkRef.current ??= (slot, i, lines, height) => {
    const isBad = Math.abs(height - (lines * LINE_HEIGHT + PAD_Y * 2)) > 0.5;
    const prev = bad.current.get(slot);
    bad.current.set(slot, { i, bad: isBad });
    // A rebind to a row that matches changes no count: no extra render while scrolling.
    if (isBad || (prev && prev.bad)) redraw();
  });
  let mismatch = 0;
  for (const r of rows) {
    const b = bad.current.get(r.slot);
    if (b && b.i === r.i && b.bad) mismatch += 1;
  }

  if (error) return <Notice message={error} />;
  return (
    <View className="ct-page">
      <View className="ct-stats">
        {m && (
          <>
            <Text className="stat">
              {m.count.toLocaleString() +
                ' / ' +
                COUNT.toLocaleString() +
                ' prepared · ' +
                (m.prepareMs / 1000).toFixed(2) +
                ' s'}
            </Text>
            <Text className="stat">{'all heights at this width ' + m.relayoutMs.toFixed(1) + ' ms'}</Text>
            <Text className="stat">
              {rows.length + ' rows drawn · first rows ' + firstAt.current.toFixed(0) + ' ms'}
            </Text>
            <Text className={mismatch ? 'stat stat-bad' : 'stat'}>
              {mismatch ? mismatch + ' height mismatches' : 'heights match'}
            </Text>
          </>
        )}
        {m && !m.done && (
          <View className="progress">
            <View className="progress-fill" style={{ width: `${(m.count / COUNT) * 100}%` }}></View>
          </View>
        )}
      </View>
      <ScrollView
        className="ct-scroll"
        testID="chat-scroll"
        onLayout={scroller.onLayout}
        onScroll={(e: { currentTarget: Element }) => {
          view.current.y = e.currentTarget.scrollTop;
          view.current.h = e.currentTarget.clientHeight;
          redraw();
        }}
      >
        <View className="ct-list" style={{ height: m ? m.height : 0 }}>
          {rows.map((r) => (
            <ChatRow
              key={r.slot}
              slot={r.slot}
              i={r.i}
              side={r.msg.side}
              text={r.msg.text}
              top={r.top}
              width={r.width}
              lines={r.lines}
              onHeight={check}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function ChatRow(props: {
  slot: number;
  i: number;
  side: string;
  text: string;
  top: number;
  width: number;
  lines: number;
  onHeight: Check;
}) {
  const rect = useRect((x) => props.onHeight(props.slot, props.i, props.lines, x.height));
  return (
    <View className={props.side === 'sent' ? 'ct-row sent' : 'ct-row recv'} style={{ top: props.top }}>
      <View
        className={props.side === 'sent' ? 'bubble sent' : 'bubble recv'}
        onLayout={rect.onLayout}
        style={{ width: props.width }}
      >
        <Text className="bubble-text" testID={'bubble-' + props.i}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}
