import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Image, Pressable, Text, StyleSheet, View, transform, type LayoutChangeEvent } from '@bake-native/react';
import { Credit } from './Credit';
import { Pack } from './Pack';
import { TouchTrace, makeTrace, traceDown, traceMove, traceUp, drawTrace } from './TouchTrace';
import { Cell, Live, Pose } from './views';
import { deck } from './deck';
import { AFFINITY, CREATURES, RARITY, SET, createBinder, drawForBinder, type Creature } from '../../shared/creatures';
import { FACE_WIDTH, Face } from './Face';
import { Glyph, Illustration } from './art';
import foil from './cards/foil.png';
import { makeTiles, projectTiles, sizeClips, surfacePoint, type Tile } from './perspective';
import '../../src/styles.css';
import './styles.css';

// The Holo Cards example (../../src/App.tsrx) in React. What the original's signals move, Views
// move here through their refs each frame (no render); the rest renders as state changes.

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
type Point = { x: number; y: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
const deg = 180 / Math.PI;

type Finger = Point & { start: Point; startOnCard: Point; down: number; multi: boolean; moved: boolean };

function makeCard() {
  return {
    trace: makeTrace(),
    action: new Cell('Swipe edge to edge'),
    fingers: new Map<number, Finger>(),
    tap: null as null | (Point & { time: number }),
    x: 0,
    y: 0,
    tiltX: 0,
    tiltY: 0,
    zoom: 1,
    twist: 0,
    turn: 1,
    targetTurn: 1,
    back: true,
    width: 280,
    height: 390,
    velocityX: 0,
    velocityY: 0,
    face: new Pose(),
    print: new Pose(),
    foil: new Pose(),
    rainbow: new Pose(),
    beam: new Pose(),
    glare: new Pose(),
    sun: new Pose(),
    stageWidth: 350,
    stageHeight: 470,
    dragX: 0,
    dragY: 0,
    shiftX: 0,
    shiftY: 0,
    hit: { x: 0, y: 0 },
    tiles: makeTiles(),
    fps: new Cell('—'),
    zoomText: new Cell('100%'),
  };
}
type Card = ReturnType<typeof makeCard>;

// A View's defaults (position, border) come before the class rules: the position from
// ../../src/styles.css is repeated inline on each View.
const styles = StyleSheet.create({
  absolute: { position: 'absolute' },
  dark: { position: 'absolute', opacity: 0 },
});

const serial = (c: Creature) => String(c.number).padStart(2, '0') + ' / ' + CREATURES.length;

// One quarter triangle of the print. It renders again only when the side or the card changes.
// Every tile prints the whole face (scaled to the card by `h.print`) and shows its own triangle.
const PrintedTile = memo(function PrintedTile({
  h,
  tile,
  c,
  back,
}: {
  h: Card;
  tile: Tile;
  c: Creature;
  back: boolean;
}) {
  return (
    <View className="print-tile" ref={tile.pose.ref()} style={{ position: 'absolute', left: tile.left, top: tile.top }}>
      <View className="diagonal-clip" ref={tile.clip.ref()} style={styles.absolute}>
        <View className="diagonal-content" ref={tile.unclip.ref()} style={styles.absolute}>
          <View className="print-sheet" style={{ left: tile.sheetLeft, top: tile.sheetTop }}>
            <View className="face-scale" ref={h.print.ref(tile.i)} style={styles.absolute}>
              <Face c={c} />
            </View>
            <Image className="printed" source={deck.back} alt="" style={{ opacity: back ? 1 : 0 }} />
            {/* The back is a plain print with a faint sheen. On the front, the foil goes with the
              rarity: a common has none (the glare and the finger's light only), a rare the holo
              foil, a secret rare the holo foil and a rainbow. */}
            <View className="laminate" style={{ opacity: back ? 0.08 : 1 }}>
              {c.rarity !== 'common' ? (
                <>
                  <View className="foil-grain" ref={h.foil.ref(tile.i)} style={styles.absolute}>
                    <Image className="foil-fill" source={foil} alt="" />
                  </View>
                  <View className="foil-beam" ref={h.beam.ref(tile.i)} style={styles.absolute} />
                </>
              ) : null}
              {c.rarity === 'secret' ? (
                <View className="rainbow" ref={h.rainbow.ref(tile.i)} style={styles.absolute} />
              ) : null}
              <View className="foil-glare" ref={h.glare.ref(tile.i)} style={styles.absolute} />
              <View className="sunlight" ref={h.sun.ref(tile.i)} style={styles.dark} />
            </View>
          </View>
        </View>
      </View>
    </View>
  );
});

function HoloCards({ cards, seen, onPack }: { cards: Creature[]; seen: ReadonlySet<string>; onPack: () => void }) {
  const [h] = useState(makeCard);
  const [index, setIndex] = useState(0);
  const [back, setBack] = useState(true);
  const stage = useRef<HTMLDivElement>(null);

  const showBack = (value: boolean) => {
    h.back = value;
    setBack(value);
  };

  useEffect(() => {
    let previous: number | null = null,
      start: number | null = null,
      frames = 0,
      raf = 0;
    let lastX = NaN,
      lastY = NaN,
      lastWidth = 0,
      lastHeight = 0,
      lastLight = -1;
    let brightness = 0,
      time = 0,
      foilX = 0,
      foilY = 0;
    const tick = (now: number) => {
      const dt = previous === null ? 0 : Math.min(0.032, (now - previous) / 1000);
      previous = now;
      // The stage's size, for the light's travel: read once it has a layout.
      if (!h.trace.box.width && stage.current) {
        const box = stage.current.getBoundingClientRect();
        if (box.width && box.height) {
          h.trace.box = box;
          h.stageWidth = box.width;
          h.stageHeight = box.height;
        }
      }
      const held = h.fingers.size > 0;
      const stiffness = held ? 220 : 95;
      const damping = held ? 23 : 15;
      const restX = Math.sin(time * 0.76),
        restY = Math.cos(time * 0.59);
      h.velocityX += ((held ? h.x : 0.15 * restX) - h.tiltX) * stiffness * dt - h.velocityX * damping * dt;
      h.velocityY += ((held ? h.y : 0.11 * restY) - h.tiltY) * stiffness * dt - h.velocityY * damping * dt;
      h.tiltX += h.velocityX * dt;
      h.tiltY += h.velocityY * dt;
      time += dt;
      const follow = 1 - Math.exp(-dt * (held ? 18 : 6));
      h.shiftX += ((held ? h.dragX : 0) - h.shiftX) * follow;
      h.shiftY += ((held ? h.dragY : 0) - h.shiftY) * follow;
      foilX += ((held ? h.x : restX * 0.27) - foilX) * follow;
      foilY += ((held ? h.y : restY * 0.21) - foilY) * follow;
      const sweep = foilX * 0.58 + foilY * 0.28 + Math.sin(time * 0.98) * 0.22;
      brightness += ((held ? 1 : 0) - brightness) * (1 - Math.exp(-dt * (held ? 28 : 17)));
      h.turn += (h.targetTurn - h.turn) * (1 - Math.exp(-dt * 11));
      const flip = Math.cos(h.turn * Math.PI);
      if (flip < 0 !== h.back) showBack(flip < 0);
      drawTrace(h.trace);
      const x = h.tiltX,
        y = h.tiltY;
      h.face.set(
        transform()
          .translate(h.shiftX, h.shiftY)
          .rotate(h.twist)
          .scale(h.zoom * Math.max(0.014, Math.abs(flip)), h.zoom),
      );
      const resized = h.width !== lastWidth || h.height !== lastHeight;
      if (resized) {
        sizeClips(h.tiles, h.width, h.height);
        h.print.set(transform().scale(h.width / FACE_WIDTH));
      }
      if (resized || Math.abs(x - lastX) >= 0.0002 || Math.abs(y - lastY) >= 0.0002) {
        projectTiles(h.tiles, h.width, h.height, x, y);
        lastX = x;
        lastY = y;
        lastWidth = h.width;
        lastHeight = h.height;
      }
      h.foil.set(
        transform()
          .translate(-foilX * 22 + Math.cos(time) * 5, -foilY * 20)
          .rotate(foilX * 5),
      );
      h.beam.set(
        transform()
          .translate(sweep * h.stageWidth * 0.72, foilY * 28)
          .rotate(-22 + foilX * 8),
      );
      h.rainbow.set(
        transform()
          .translate(sweep * h.stageWidth * 0.3, foilY * 40)
          .rotate(foilX * 14),
      );
      h.glare.set(transform().translate(foilX * h.stageWidth * 0.41, foilY * h.stageHeight * 0.37));
      if (held || brightness > 0.003) {
        const spot = surfacePoint(h.height, x, y, h.hit.x / Math.max(0.08, Math.abs(flip)), h.hit.y);
        h.sun.set(
          transform()
            .translate(spot.x, spot.y)
            .scale(1 / h.zoom),
        );
      }
      const light = brightness < 0.003 ? 0 : brightness;
      if (light !== lastLight) {
        h.sun.opacity(light);
        lastLight = light;
      }
      if (start === null) start = now;
      else frames++;
      if (now - start >= 1000) {
        h.fps.set(String(Math.round((frames * 1000) / (now - start))));
        start = now;
        frames = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const setZoom = (value: number) => {
    h.zoom = clamp(value, 0.7, 1.75);
    h.zoomText.set(Math.round(h.zoom * 100) + '%');
  };
  const reset = () => {
    setZoom(1);
    h.twist = 0;
    h.x = 0;
    h.y = 0;
  };
  const cardPoint = (x: number, y: number) => {
    const box = h.trace.box;
    const dx = (x - box.x - box.width / 2 - h.shiftX) / h.zoom;
    const dy = (y - box.y - box.height / 2 - h.shiftY) / h.zoom;
    const a = h.twist / deg;
    return { x: dx * Math.cos(a) + dy * Math.sin(a), y: dy * Math.cos(a) - dx * Math.sin(a) };
  };
  const aim = (x: number, y: number) => {
    h.hit = cardPoint(x, y);
    h.x = clamp((2 * h.hit.x) / h.width, -1, 1);
    h.y = clamp((2 * h.hit.y) / h.height, -1, 1);
  };
  const flip = () => {
    h.targetTurn += 1;
    h.action.set('Flip');
  };
  const choose = (i: number) => {
    if (i === index && h.targetTurn % 2 === 0) return;
    h.turn = 0;
    h.targetTurn = 0;
    h.tap = null;
    reset();
    showBack(false);
    setIndex(i);
    h.action.set('Tilt');
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (h.fingers.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    traceDown(h.trace, e);
    h.stageWidth = h.trace.box.width || h.stageWidth;
    h.stageHeight = h.trace.box.height || h.stageHeight;
    const p = { x: e.clientX, y: e.clientY };
    h.fingers.set(e.pointerId, {
      ...p,
      start: p,
      startOnCard: cardPoint(p.x, p.y),
      down: performance.now(),
      multi: false,
      moved: false,
    });
    h.action.set(h.fingers.size === 2 ? 'Pinch + twist' : 'Tilt');
    if (h.fingers.size === 2) {
      h.tap = null;
      h.dragX = 0;
      h.dragY = 0;
      for (const f of h.fingers.values()) f.multi = true;
      const [first, second] = h.fingers.values();
      aim((first.x + second.x) / 2, (first.y + second.y) / 2);
    } else {
      h.dragX = 0;
      h.dragY = 0;
      aim(p.x, p.y);
    }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = h.fingers.get(e.pointerId);
    if (!p) return;
    traceMove(h.trace, e);
    const next = { x: e.clientX, y: e.clientY };
    if (dist(p.start, next) > 8) p.moved = true;
    if (h.fingers.size === 2) {
      const [a, b] = h.fingers.values();
      const anchor = a === p ? b : a;
      const before = dist(anchor, p),
        after = dist(anchor, next);
      if (before > 4 && after > 4) {
        setZoom((h.zoom * after) / before);
        const delta = angle(anchor, next) - angle(anchor, p);
        h.twist += Math.atan2(Math.sin(delta), Math.cos(delta)) * deg;
      }
      aim((anchor.x + next.x) / 2, (anchor.y + next.y) / 2);
    } else {
      aim(next.x, next.y);
      if (!p.multi) {
        // A short drag should be felt even when it starts in the center of either face.
        h.x = clamp(h.x + (h.hit.x - p.startOnCard.x) / h.width, -1, 1);
        h.y = clamp(h.y + (h.hit.y - p.startOnCard.y) / h.height, -1, 1);
        h.dragX = clamp((next.x - p.start.x) * 0.14, -14, 14);
        h.dragY = clamp((next.y - p.start.y) * 0.14, -14, 14);
      }
    }
    Object.assign(p, next);
  };
  const end = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const p = h.fingers.get(e.pointerId);
    if (!p) return;
    traceUp(h.trace, e);
    h.fingers.delete(e.pointerId);
    const now = performance.now(),
      elapsed = now - p.down;
    const finish = cardPoint(e.clientX, e.clientY);
    const start = p.startOnCard;
    const edge = h.width * 0.32;
    const crossed = (start.x < -edge && finish.x > edge) || (start.x > edge && finish.x < -edge);
    const horizontal = Math.abs(finish.y - start.y) < Math.abs(finish.x - start.x) * 0.45;
    if (
      !cancelled &&
      !p.multi &&
      crossed &&
      horizontal &&
      Math.abs(start.x) <= h.width * 0.58 &&
      Math.abs(start.y) <= h.height * 0.51
    ) {
      flip();
      h.tap = null;
    } else if (
      !cancelled &&
      !p.multi &&
      !p.moved &&
      elapsed < 260 &&
      Math.hypot(e.clientX - p.start.x, e.clientY - p.start.y) < 8
    ) {
      if (h.tap && now - h.tap.time < 320 && dist(p, h.tap) < 32) {
        reset();
        h.action.set('Reset');
        h.tap = null;
      } else h.tap = { x: p.x, y: p.y, time: now };
    } else h.tap = null;
    for (const left of h.fingers.values()) {
      aim(left.x, left.y);
      h.action.set('Tilt');
    }
  };
  const layout = ({
    nativeEvent: {
      layout: { width, height },
    },
  }: LayoutChangeEvent) => {
    if (width && height) {
      h.width = width;
      h.height = height;
    }
  };
  const card = cards[index];
  const a = AFFINITY[card.affinity];
  return (
    <View className="binder">
      <View className="binder-mast">
        <Text className="wordmark">Holo Cards</Text>
      </View>
      <View
        className={'card-room ' + card.affinity}
        testID="card-stage"
        ref={stage}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => end(e, false)}
        onPointerCancel={(e) => end(e, true)}
      >
        <View
          className="playing-card"
          testID="card-print"
          accessibilityRole="image"
          accessibilityLabel={back ? 'Card back' : card.name + ' card front'}
          ref={h.face.ref()}
          onLayout={layout}
        >
          {h.tiles.map((tile) => (
            <PrintedTile key={tile.i} h={h} tile={tile} c={card} back={back} />
          ))}
        </View>
        <View className="card-hud">
          <View className="metric">
            {back ? 'Back' : 'Front'} · <Live cell={h.zoomText} />
          </View>
          <View className="metric">
            <Live cell={h.action} />
          </View>
          <View className="metric">
            <Live cell={h.fps} /> FPS
          </View>
        </View>
        <TouchTrace trace={h.trace} />
      </View>
      <View className="details">
        <View className="caption">
          <Text className="series">{`${SET} · ${RARITY[card.rarity].label}`}</Text>
          <Text className="serial">{serial(card)}</Text>
        </View>
        <View className="name-row">
          <Text accessibilityRole="heading">{card.name}</Text>
          <Pressable className="turn" onPress={flip}>
            Flip ↻
          </Pressable>
        </View>
        <Text className="hint">
          Drag to tilt. Swipe from one side edge to the other to flip. Pinch and twist to zoom and rotate. Double-tap to
          reset.
        </Text>
        <View className="binder-picks">
          {cards.map((item, i) => (
            <Pressable
              key={item.id}
              className={i === index ? 'mini chosen' : 'mini'}
              accessibilityLabel={item.name}
              testID={'card-pick-' + i}
              aria-pressed={i === index}
              onPress={() => choose(i)}
            >
              <View className="mini-stock" style={{ backgroundColor: AFFINITY[item.affinity].light }}>
                <View className="mini-window">
                  <Illustration c={item} />
                </View>
                <View className="mini-glyph">
                  <Glyph affinity={item.affinity} size={12} />
                </View>
                <Text className="mini-number">{String(item.number).padStart(2, '0')}</Text>
              </View>
            </Pressable>
          ))}
        </View>
        <View className="binder-row">
          <View className="dex">
            {CREATURES.map((c) => (
              <View
                key={c.id}
                className={seen.has(c.id) ? 'dex-slot seen' : 'dex-slot'}
                style={{ backgroundColor: seen.has(c.id) ? AFFINITY[c.affinity].color : '#2a2530' }}
              />
            ))}
          </View>
          <Text className="dex-count">{`${seen.size} / ${CREATURES.length} collected`}</Text>
          <Pressable className="turn replay" onPress={onPack}>
            New pack ↺
          </Pressable>
        </View>
        <Credit />
      </View>
    </View>
  );
}

export default function App() {
  const [room, setRoom] = useState<'pack' | 'cards'>('pack');
  // The binder lives in memory: the cards of the last pack and every card seen so far. The first
  // pack is the starter; later packs are drawn as they open.
  const [binder, setBinder] = useState(createBinder);
  const open = () => {
    setBinder(drawForBinder(binder, Math.random));
    setRoom('cards');
  };
  return room === 'pack' ? (
    <Pack onOpen={open} />
  ) : (
    <HoloCards cards={binder.cards} seen={binder.seen} onPack={() => setRoom('pack')} />
  );
}
