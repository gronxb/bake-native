import { memo, useEffect, useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';
import {
  COUNTS,
  PER_FRAME,
  R_IN,
  R_OUT,
  cellRefs,
  choose,
  chooseMode,
  commas,
  hud,
  loop,
  marker,
  markerRef,
  onDown,
  onMove,
  onUp,
  pose,
  setSpeed as setLoopSpeed,
  shockwaves,
  startLoop,
} from './stress.js';
import { revealTiles } from '../../src/tiles.js';
import { touchHint } from '../../src/touch.js';
import '../../src/styles.css';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'bake-slider': IntrinsicElements['input'];
    }
  }
}

// The React version of examples/stress-views (src/App.tsrx), on the same stylesheet: COUNTS[k]
// rounded tiles, each a real native view (a View), laid out on a grid whose colors draw a
// pixel-art octopus. A plain requestAnimationFrame loop (./stress.js, the Octane app's code) moves
// them by writing each tile's View ref (setTransform), so a frame touches exactly the views that
// moved and no component renders. The HUD renders twice a second.

// Keep previously mounted groups out of reconciliation as the next tiles appear.
const TileBatch = memo(function TileBatch({ group, g }: { group: { id: number }[]; g: typeof loop.g }) {
  const size = g.size;
  const radius = Math.max(1, Math.round(g.size * 0.28));
  return (
    <>
      {group.map((c) => (
        <View
          key={c.id}
          ref={cellRefs[c.id]}
          className="cell"
          style={{
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: g.color[c.id],
            transform: pose[c.id],
          }}
        />
      ))}
    </>
  );
});

function Hud() {
  const [h, setH] = useState({ ...hud });
  useEffect(() => startLoop(setH), []);
  return (
    <View className="hud" testID="hud">
      <View className="hud-item hud-rate">
        <Text role="paragraph" className="hud-value" testID="fps">
          {h.fps}
        </Text>
        <Text role="paragraph" className="hud-label">{h.label}</Text>
      </View>
      <View className="hud-item">
        <Text role="paragraph" className="hud-value" testID="js-ms">
          {h.js}
        </Text>
        <Text role="paragraph" className="hud-label">JS / FRAME</Text>
      </View>
      <View className="hud-item">
        <Text role="paragraph" className="hud-value" testID="views-per-frame">
          {h.vpf}
        </Text>
        <Text role="paragraph" className="hud-label">VIEWS / FRAME</Text>
      </View>
    </View>
  );
}

export default function App() {
  const [n, setN] = useState(loop.n);
  const [mode, setMode] = useState(loop.mode);
  const [speed, setSpeed] = useState(loop.speed);
  const [shocking, setShocking] = useState(false);
  const [hint, setHint] = useState(touchHint);
  const [visible, setVisible] = useState(1);
  useEffect(() => revealTiles(loop.g.groups, setVisible), []);
  const g = loop.g;
  const groups = mode === 'touch' && !shocking ? g.groups.slice(0, visible) : g.groups;

  // The speed follows the thumb: React's onChange of a range runs while it moves, on native as in
  // React DOM.
  const onSpeed = (e: { currentTarget: { value: string } }) => {
    setLoopSpeed(Number(e.currentTarget.value));
    setSpeed(loop.speed);
  };
  const ring = Math.round(R_OUT * 2);
  const disk = Math.round(R_IN * 1.5);
  return (
    <View className="page">
      <Text role="paragraph" className="title" testID="title">
        {commas(groups.length * groups[0].length) + ' native views'}
      </Text>
      <Text role="paragraph" className="subtitle">Each one moved by a plain JavaScript loop, frame by frame</Text>
      <Hud />
      <View
        className="stage"
        testID="stage"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => {
          const next = onUp(e);
          if (next) setHint(next);
        }}
        onPointerCancel={onUp}
      >
        {groups.map((group) => (
          <TileBatch key={group[0].id} group={group} g={g} />
        ))}
        <View
          ref={markerRef}
          className="touch"
          testID="touch"
          style={{ width: ring, height: ring, transform: marker.at, opacity: marker.shown }}
        >
          <View className="touch-ring" style={{ width: ring, height: ring }} />
          <View
            className="touch-disk"
            style={{
              left: R_OUT - disk / 2,
              top: R_OUT - disk / 2,
              width: disk,
              height: disk,
              borderRadius: disk / 2,
            }}
          />
          <View className="touch-dot" style={{ left: R_OUT - 5, top: R_OUT - 5 }} />
        </View>
      </View>
      <Text role="paragraph" className="hint" testID="hint">
        {mode === 'touch' ? hint : PER_FRAME + ' tiles a frame cycle through three formations'}
      </Text>
      <View className="controls">
        <View className="row">
          <Pressable
            className={mode === 'touch' ? 'count count-on' : 'count'}
            testID="mode-touch"
            onPress={() => {
              if (chooseMode('touch')) {
                setShocking(false);
                setHint(touchHint);
                setMode('touch');
              }
            }}
          >
            Touch
          </Pressable>
          <Pressable
            className={mode === 'auto' ? 'count count-on' : 'count'}
            testID="mode-auto"
            onPress={() => {
              if (chooseMode('auto')) {
                setShocking(false);
                setMode('auto');
              }
            }}
          >
            {'Auto · ' + PER_FRAME + '/frame'}
          </Pressable>
          <Pressable
            className={shocking ? 'count count-on' : 'count'}
            testID="shockwaves"
            onPress={() => {
              const on = shockwaves();
              setHint(touchHint);
              setMode('touch');
              setShocking(on);
            }}
          >
            Shockwaves
          </Pressable>
        </View>
        {mode === 'auto' && (
          <View className="row">
            <Text className="speed-label">{'Speed ' + speed.toFixed(2) + 'x'}</Text>
            {import.meta.env.BAKE_TARGET === 'web' ? (
              <input type="range"
                className="slider"
                min="0"
                max="3"
                step="0.25"
                value={speed}
                aria-label="Speed"
                data-testid="speed"
                onChange={onSpeed}
              />
            ) : (
              <bake-slider
                className="slider"
                min="0"
                max="3"
                step="0.25"
                value={speed}
                aria-label="Speed"
                data-testid="speed"
                onChange={onSpeed}
              />
            )}
          </View>
        )}
        <View className="row">
          {COUNTS.map((count) => (
            <Pressable
              className={count === n ? 'count count-on' : 'count'}
              key={count}
              testID={'count-' + count}
              onPress={() => {
                choose(count);
                setHint(touchHint);
                setShocking(false);
                setN(count);
              }}
            >
              {commas(count)}
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}
