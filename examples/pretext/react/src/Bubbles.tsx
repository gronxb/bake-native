import { Text, View, type ViewRef } from '@bake-native/react';
import { useState, useEffect, useRef, type PointerEvent } from 'react';
import { Notice } from './Notice';
import { useRect } from './use-rect';
import { MESSAGES, prepareBubbles, bubbleWidths, LINE_HEIGHT, PAD_Y } from '../../src/bubbles-model.js';

const MIN_CHAT = 200;

type Message = { side: string; text: string };

// The React version of examples/pretext's Bubbles.tsrx. Drag the width handle: every move re-runs
// the shrink-wrap search for every bubble (pure arithmetic on the prepared texts). The left chat
// is the engine's own CSS (`fit-content` under a max-width); the right one sets each bubble to the
// width Pretext found.
export function Bubbles() {
  const [prep, setPrep] = useState<any>(null);
  const [room, setRoom] = useState(0);
  const [chat, setChat] = useState(0);
  const [mismatch, setMismatch] = useState(0);
  const [trackW, setTrackW] = useState(0);
  const [error, setError] = useState('');
  const sliderRef = useRef<ViewRef>(null);
  const track = useRef<{ x: number; w: number; drag: number | null }>({ x: 0, w: 1, drag: null });
  const seen = useRef(new Map<number, boolean>());

  useEffect(() => {
    try {
      setPrep(prepareBubbles(MESSAGES));
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
  }, []);

  const maxChat = Math.max(MIN_CHAT, Math.min(room - 66, 520));
  const chatWidth = Math.max(MIN_CHAT, Math.min(chat || maxChat, maxChat));
  const bubbleMax = Math.floor(chatWidth * 0.8);
  let result: any = null;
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

  const setFromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const t = track.current;
    const f = Math.max(0, Math.min(1, (e.clientX - t.x) / t.w));
    setChat(Math.round(MIN_CHAT + f * (maxChat - MIN_CHAT)));
  };
  const fraction = maxChat > MIN_CHAT ? (chatWidth - MIN_CHAT) / (maxChat - MIN_CHAT) : 1;

  // Pretext's line count against the engine's own wrap of the same bubble at that width.
  const check = (i: number, height: number) => {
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

  if (error) return <Notice message={error} />;
  return (
    <View className="bb-page" onLayout={page.onLayout}>
      <View className="bb-controls">
        <View className="bb-row">
          <Text className="label">Chat width</Text>
          <Text className="value">{chatWidth + ' px'}</Text>
        </View>
        <View
          ref={sliderRef}
          className="slider"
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
          onPointerUp={() => {
            track.current.drag = null;
          }}
          onPointerCancel={() => {
            track.current.drag = null;
          }}
        >
          <View className="slider-rail"></View>
          <View className="slider-fill" style={{ width: fraction * trackW }}></View>
          <View className="slider-thumb" style={{ left: fraction * trackW - 12 }}></View>
        </View>
        {result && (
          <View className="bb-stats">
            <Text className="stat">{'relayout ' + relayout.toFixed(2) + ' ms'}</Text>
            <Text className="stat">{'prepare ' + prep.ms.toFixed(1) + ' ms'}</Text>
            <Text className={mismatch ? 'stat stat-bad' : 'stat'}>
              {mismatch ? mismatch + ' line mismatches' : 'lines match'}
            </Text>
          </View>
        )}
      </View>
      <View className="bb-panels">
        <View className="panel">
          <Text className="panel-title">CSS fit-content</Text>
          <Text className="panel-metric">
            {result ? 'Wasted ' + Math.round(result.wasted).toLocaleString() + ' px²' : ' '}
          </Text>
          <View className="chat" style={{ width: chatWidth }}>
            {(MESSAGES as Message[]).map((m) => (
              <View
                className={m.side === 'sent' ? 'bubble sent' : 'bubble recv'}
                key={m.text}
                style={{ maxWidth: bubbleMax }}
              >
                <Text className="bubble-text">{m.text}</Text>
              </View>
            ))}
          </View>
        </View>
        <View className="panel">
          <Text className="panel-title">Pretext shrink-wrap</Text>
          <Text className="panel-metric">Wasted 0 px²</Text>
          <View className="chat" style={{ width: chatWidth }}>
            {(MESSAGES as Message[]).map((m, i) => (
              <TightBubble
                key={m.text}
                m={m}
                width={result ? result.widths[i].tightWidth : 0}
                max={bubbleMax}
                onHeight={(h) => check(i, h)}
              />
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

function TightBubble({
  m,
  width,
  max,
  onHeight,
}: {
  m: Message;
  width: number;
  max: number;
  onHeight: (height: number) => void;
}) {
  const r = useRect((rect) => onHeight(rect.height));
  return (
    <View
      onLayout={r.onLayout}
      className={m.side === 'sent' ? 'bubble sent' : 'bubble recv'}
      style={{ width: width ? width : 'auto', maxWidth: max }}
    >
      <Text className="bubble-text">{m.text}</Text>
    </View>
  );
}
