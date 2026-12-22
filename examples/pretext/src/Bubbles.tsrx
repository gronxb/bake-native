import { Text, View } from '@bake-native/octane';
import { useState, useEffect, useRef } from 'octane';
import { Notice } from './Notice.tsrx';
import { useRect } from './use-rect.tsrx';
import { MESSAGES, prepareBubbles, bubbleWidths, LINE_HEIGHT, PAD_Y } from './bubbles-model.js';

const MIN_CHAT = 200;

// Drag the width handle: every move re-runs the shrink-wrap search for every bubble (pure
// arithmetic on the prepared texts). The left chat is the engine's own CSS (`fit-content` under a
// max-width); the right one sets each bubble to the width Pretext found.
export function Bubbles() @{
  const [prep, setPrep] = useState(null);
  const [room, setRoom] = useState(0);
  const [chat, setChat] = useState(0);
  const [mismatch, setMismatch] = useState(0);
  const [trackW, setTrackW] = useState(0);
  const [error, setError] = useState('');
  const sliderRef = useRef(null);
  const track = useRef({ x: 0, w: 1, drag: null });
  const seen = useRef(new Map());

  useEffect(() => {
    try {
      setPrep(prepareBubbles(MESSAGES));
    } catch (e) {
      setError(String(e?.message ?? e));
    }
  }, []);

  const maxChat = Math.max(MIN_CHAT, Math.min(room - 66, 520));
  const chatWidth = Math.max(MIN_CHAT, Math.min(chat || maxChat, maxChat));
  const bubbleMax = Math.floor(chatWidth * 0.8);
  let result = null;
  let relayout = 0;
  if (prep) {
    const t0 = performance.now();
    result = bubbleWidths(prep.prepared, bubbleMax);
    relayout = performance.now() - t0;
  }

  const page = useRect((r) => setRoom(r.width));
  const slider = useRect((r) => {
    track.current.w = Math.max(1, r.width);
    setTrackW(r.width);
  });

  const setFromPointer = (e) => {
    const t = track.current;
    const f = Math.max(0, Math.min(1, (e.clientX - t.x) / t.w));
    setChat(Math.round(MIN_CHAT + f * (maxChat - MIN_CHAT)));
  };
  const fraction = maxChat > MIN_CHAT ? (chatWidth - MIN_CHAT) / (maxChat - MIN_CHAT) : 1;

  // Pretext's line count against the engine's own wrap of the same bubble at that width.
  const check = (i, height) => {
    if (!result) return;
    const expected = result.widths[i].lines * LINE_HEIGHT + PAD_Y * 2;
    const m = seen.current;
    const bad = Math.abs(height - expected) > 0.5;
    if (m.get(i) === bad) return;
    m.set(i, bad);
    let n = 0;
    for (const v of m.values()) if (v) n += 1;
    setMismatch(n);
  };

  @if (error) {
    <Notice message={error} />
  } @else {
  <View class="bb-page" onLayout={page.onLayout}>
    <View class="bb-controls">
      <View class="bb-row">
        <Text class="label">Chat width</Text>
        <Text class="value">{chatWidth + ' px'}</Text>
      </View>
      <View
        ref={sliderRef}
        class="slider"
        onLayout={slider.onLayout}
        onPointerDown={(e) => {
          sliderRef.current?.measureInWindow((x, _y, width) => {
            if (width > 0) {
              track.current.x = x;
              track.current.w = width;
            }
          });
          e.currentTarget.setPointerCapture(e.pointerId);
          track.current.drag = e.pointerId;
          setFromPointer(e);
        }}
        onPointerMove={(e) => {
          if (track.current.drag === e.pointerId) setFromPointer(e);
        }}
        onPointerUp={() => (track.current.drag = null)}
        onPointerCancel={() => (track.current.drag = null)}
      >
        <View class="slider-rail"></View>
        <View class="slider-fill" style={{ width: fraction * trackW + 'px' }}></View>
        <View class="slider-thumb" style={{ left: fraction * trackW - 12 + 'px' }}></View>
      </View>
      @if (result) {
        <View class="bb-stats">
          <Text class="stat">{'relayout ' + relayout.toFixed(2) + ' ms'}</Text>
          <Text class="stat">{'prepare ' + prep.ms.toFixed(1) + ' ms'}</Text>
          <Text class={mismatch ? 'stat stat-bad' : 'stat'}>{mismatch ? mismatch + ' line mismatches' : 'lines match'}</Text>
        </View>
      }
    </View>
    <View class="bb-panels">
      <View class="panel">
        <Text class="panel-title">CSS fit-content</Text>
        <Text class="panel-metric">{result ? 'Wasted ' + Math.round(result.wasted).toLocaleString() + ' px²' : ' '}</Text>
        <View class="chat" style={{ width: chatWidth + 'px' }}>
          @for (const m of MESSAGES; key m.text) {
            <View class={m.side === 'sent' ? 'bubble sent' : 'bubble recv'} style={{ maxWidth: bubbleMax + 'px' }}>
              <Text class="bubble-text">{m.text}</Text>
            </View>
          }
        </View>
      </View>
      <View class="panel">
        <Text class="panel-title">Pretext shrink-wrap</Text>
        <Text class="panel-metric">Wasted 0 px²</Text>
        <View class="chat" style={{ width: chatWidth + 'px' }}>
          @for (const m of MESSAGES; key m.text) {
            <TightBubble m={m} width={result ? result.widths[MESSAGES.indexOf(m)].tightWidth : 0} max={bubbleMax} onHeight={(h) => check(MESSAGES.indexOf(m), h)} />
          }
        </View>
      </View>
    </View>
  </View>
  }
}

function TightBubble(props) @{
  const r = useRect((rect) => props.onHeight(rect.height));
  <View
    onLayout={r.onLayout}
    class={props.m.side === 'sent' ? 'bubble sent' : 'bubble recv'}
    style={{ width: props.width ? props.width + 'px' : 'auto', maxWidth: props.max + 'px' }}
  >
    <Text class="bubble-text">{props.m.text}</Text>
  </View>
}
