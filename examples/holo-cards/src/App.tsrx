import { useEffect, useState } from 'octane';
import { createScope } from 'octane/signals';
import { Image, Pressable, Text, View, transform } from '@bake-native/octane';
import { Credit } from './Credit.tsrx';
import { Pack } from './Pack.tsrx';
import { TouchTrace, makeTrace$, traceDown, traceMove, traceUp, drawTrace } from './TouchTrace.tsrx';
import { deck } from './deck.js';
import foil from './cards/foil.png';
import { makeTiles, projectTiles, sizeClips, surfacePoint } from './perspective.js';
import { AFFINITY, CREATURES, RARITY, SET, createBinder, drawForBinder, type Creature } from '../shared/creatures';
import { FACE_WIDTH, Face } from './Face.tsrx';
import { Glyph, Illustration } from './Art.tsrx';

const AFFINITY_CLASS = {
  ember: 'card-room ember',
  tide: 'card-room tide',
  grove: 'card-room grove',
  volt: 'card-room volt',
  umbra: 'card-room umbra',
  prism: 'card-room prism',
};

const serial = (c: Creature) => String(c.number).padStart(2, '0') + ' / ' + CREATURES.length;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const deg = 180 / Math.PI;

function makeCard$() {
  const scope = createScope({ scopeKey: 'holo-binder' });
  const optical$ = () => scope.signal$(null, transform());
  return {
    scope, trace: makeTrace$(scope), action$: scope.signal$(null, 'Swipe edge to edge'), fingers: new Map(), tap: null, x: 0, y: 0, tiltX: 0, tiltY: 0,
    zoom: 1, twist: 0, turn: 1, targetTurn: 1, back: true, width: 280, height: 390, velocityX: 0, velocityY: 0,
    face$: optical$(), print$: optical$(), foil$: optical$(), beam$: optical$(), rainbow$: optical$(), glare$: optical$(),
    sun$: optical$(), brightness$: scope.signal$(null, 0), stageWidth: 350, stageHeight: 470,
    dragX: 0, dragY: 0, shiftX: 0, shiftY: 0, hit: { x: 0, y: 0 }, tiles: makeTiles(scope),
    fps$: scope.signal$(null, '—'), zoom$: scope.signal$(null, '100%'),
  };
}

function PrintedTile({ h, tile, card, back }) @{
  <View class="print-tile" aria-hidden="true" style={{ left: tile.left, top: tile.top, transform: tile.pose$ }}>
    <View class="diagonal-clip" style={{ transform: tile.clip$ }}>
      <View class="diagonal-content" style={{ transform: tile.unclip$ }}>
        <View class="print-sheet" style={{ left: tile.sheetLeft, top: tile.sheetTop }}>
          @if (back) { <Image class="printed" source={deck.back} alt="" /> }
          @else { <View class="face-scale" style={{ transform: h.print$ }}><Face c={card} /></View> }
          <View class="laminate" style={{ opacity: back ? .08 : 1 }}>
            @if (!back && card.rarity !== 'common') {
              <>
                <Image class="foil-grain" source={foil} alt="" style={{ transform: h.foil$ }} />
                <View class="foil-beam" style={{ transform: h.beam$ }} />
              </>
            }
            @if (!back && card.rarity === 'secret') {
              <View class="rainbow" style={{ transform: h.rainbow$ }} />
            }
            <View class="foil-glare" style={{ transform: h.glare$ }} />
            @if (!back) { <View class="sunlight" style={{ transform: h.sun$, opacity: h.brightness$ }} /> }
          </View>
        </View>
      </View>
    </View>
  </View>
}

function BinderPick({ item, index, selected, choose }: { item: Creature; index: number; selected: boolean; choose: (index: number) => void }) @{
  <Pressable class={selected ? 'mini chosen' : 'mini'} accessibilityLabel={item.name} testID={'card-pick-' + index}
    aria-pressed={selected} onPress={() => choose(index)}>
    <View class="mini-stock" style={{ backgroundColor: AFFINITY[item.affinity].light }}>
      <View class="mini-window"><Illustration c={item} /></View>
      <View class="mini-glyph"><Glyph affinity={item.affinity} size={12} /></View>
      <Text class="mini-number">{String(item.number).padStart(2, '0')}</Text>
    </View>
  </Pressable>
}

function HoloCards({ cards, seen, onPack }: { cards: Creature[]; seen: ReadonlySet<string>; onPack: () => void }) @{
  const [h] = useState(makeCard$);
  const [index, setIndex] = useState(0);
  const [back, setBack] = useState(true);

  const showBack = value => {
    h.back = value;
    setBack(value);
  };

  useEffect(() => {
    let previous = null, start = null, frames = 0, raf;
    let lastX = NaN, lastY = NaN, lastWidth = 0, lastHeight = 0;
    let brightness = 0, time = 0, foilX = 0, foilY = 0;
    const tick = now => {
      const dt = previous === null ? 0 : Math.min(0.032, (now - previous) / 1000);
      previous = now;
      const held = h.fingers.size > 0;
      const stiffness = held ? 220 : 95;
      const damping = held ? 23 : 15;
      const restX = Math.sin(time * .76), restY = Math.cos(time * .59);
      h.velocityX += ((held ? h.x : .15 * restX) - h.tiltX) * stiffness * dt - h.velocityX * damping * dt;
      h.velocityY += ((held ? h.y : .11 * restY) - h.tiltY) * stiffness * dt - h.velocityY * damping * dt;
      h.tiltX += h.velocityX * dt;
      h.tiltY += h.velocityY * dt;
      time += dt;
      const follow = 1 - Math.exp(-dt * (held ? 18 : 6));
      h.shiftX += ((held ? h.dragX : 0) - h.shiftX) * follow;
      h.shiftY += ((held ? h.dragY : 0) - h.shiftY) * follow;
      foilX += ((held ? h.x : restX * .27) - foilX) * follow;
      foilY += ((held ? h.y : restY * .21) - foilY) * follow;
      const sweep = foilX * .58 + foilY * .28 + Math.sin(time * .98) * .22;
      brightness += ((held ? 1 : 0) - brightness) * (1 - Math.exp(-dt * (held ? 28 : 17)));
      h.turn += (h.targetTurn - h.turn) * (1 - Math.exp(-dt * 11));
      const flip = Math.cos(h.turn * Math.PI);
      if ((flip < 0) !== h.back) showBack(flip < 0);
      drawTrace(h.trace);
      const x = h.tiltX, y = h.tiltY;
      h.scope.batch(() => {
        h.face$.set(transform().translate(h.shiftX, h.shiftY).rotate(h.twist).scale(h.zoom * Math.max(.014, Math.abs(flip)), h.zoom));
        const resized = h.width !== lastWidth || h.height !== lastHeight;
        if (resized) {
          sizeClips(h.tiles, h.width, h.height);
          h.print$.set(transform().scale(h.width / FACE_WIDTH));
        }
        if (resized || Math.abs(x - lastX) >= .0002 || Math.abs(y - lastY) >= .0002) {
          projectTiles(h.tiles, h.width, h.height, x, y);
          lastX = x; lastY = y; lastWidth = h.width; lastHeight = h.height;
        }
        h.foil$.set(transform().translate(-foilX * 22 + Math.cos(time) * 5, -foilY * 20).rotate(foilX * 5));
        h.beam$.set(transform().translate(sweep * h.stageWidth * .72, foilY * 28).rotate(-22 + foilX * 8));
        h.rainbow$.set(transform().translate(sweep * h.stageWidth * .3, foilY * 40).rotate(foilX * 14));
        h.glare$.set(transform().translate(foilX * h.stageWidth * .41, foilY * h.stageHeight * .37));
        if (held || brightness > .003) {
          const spot = surfacePoint(h.height, x, y, h.hit.x / Math.max(.08, Math.abs(flip)), h.hit.y);
          h.sun$.set(transform().translate(spot.x, spot.y).scale(1 / h.zoom));
        }
        h.brightness$.set(brightness < .003 ? 0 : brightness);
      });
      if (start === null) start = now;
      else frames++;
      if (now - start >= 1000) { h.fps$.set(String(Math.round(frames * 1000 / (now - start)))); start = now; frames = 0; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const setZoom = value => {
    h.zoom = clamp(value, 0.7, 1.75);
    h.zoom$.set(Math.round(h.zoom * 100) + '%');
  };
  const reset = () => { setZoom(1); h.twist = 0; h.x = 0; h.y = 0; };
  const cardPoint = (x, y) => {
    const box = h.trace.box;
    const dx = (x - box.x - box.width / 2 - h.shiftX) / h.zoom;
    const dy = (y - box.y - box.height / 2 - h.shiftY) / h.zoom;
    const a = h.twist / deg;
    return { x: dx * Math.cos(a) + dy * Math.sin(a), y: dy * Math.cos(a) - dx * Math.sin(a) };
  };
  const aim = (x, y) => {
    h.hit = cardPoint(x, y);
    h.x = clamp(2 * h.hit.x / h.width, -1, 1);
    h.y = clamp(2 * h.hit.y / h.height, -1, 1);
  };
  const flip = () => { h.targetTurn += 1; h.action$.set('Flip'); };
  const choose = i => {
    if (i === index && h.targetTurn % 2 === 0) return;
    h.turn = 0; h.targetTurn = 0;
    h.tap = null; reset(); showBack(false); setIndex(i); h.action$.set('Tilt');
  };
  const down = e => {
    if (h.fingers.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    traceDown(h.trace, e);
    const p = { x: e.clientX, y: e.clientY };
    h.fingers.set(e.pointerId, { ...p, start: p, startOnCard: cardPoint(p.x, p.y), down: performance.now(),
      multi: false, moved: false });
    h.action$.set(h.fingers.size === 2 ? 'Pinch + twist' : 'Tilt');
    if (h.fingers.size === 2) {
      h.tap = null;
      h.dragX = 0; h.dragY = 0;
      for (const f of h.fingers.values()) f.multi = true;
      const [first, second] = h.fingers.values();
      aim((first.x + second.x) / 2, (first.y + second.y) / 2);
    } else { h.dragX = 0; h.dragY = 0; aim(p.x, p.y); }
  };
  const move = e => {
    const p = h.fingers.get(e.pointerId);
    if (!p) return;
    traceMove(h.trace, e);
    const next = { x: e.clientX, y: e.clientY };
    if (dist(p.start, next) > 8) p.moved = true;
    if (h.fingers.size === 2) {
      const [a, b] = h.fingers.values();
      const anchor = a === p ? b : a;
      const before = dist(anchor, p), after = dist(anchor, next);
      if (before > 4 && after > 4) {
        setZoom(h.zoom * after / before);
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
        h.dragX = clamp((next.x - p.start.x) * .14, -14, 14);
        h.dragY = clamp((next.y - p.start.y) * .14, -14, 14);
      }
    }
    Object.assign(p, next);
  };
  const end = (e, cancelled) => {
    const p = h.fingers.get(e.pointerId);
    if (!p) return;
    traceUp(h.trace, e);
    h.fingers.delete(e.pointerId);
    const now = performance.now(), elapsed = now - p.down;
    const finish = cardPoint(e.clientX, e.clientY);
    const start = p.startOnCard;
    const edge = h.width * .32;
    const crossed = (start.x < -edge && finish.x > edge) || (start.x > edge && finish.x < -edge);
    const horizontal = Math.abs(finish.y - start.y) < Math.abs(finish.x - start.x) * .45;
    if (!cancelled && !p.multi && crossed && horizontal &&
        Math.abs(start.x) <= h.width * .58 && Math.abs(start.y) <= h.height * .51) {
      flip(); h.tap = null;
    } else if (!cancelled && !p.multi && !p.moved && elapsed < 260 &&
        Math.hypot(e.clientX - p.start.x, e.clientY - p.start.y) < 8) {
      if (h.tap && now - h.tap.time < 320 && dist(p, h.tap) < 32) {
        reset(); h.action$.set('Reset'); h.tap = null;
      } else h.tap = { x: p.x, y: p.y, time: now };
    } else h.tap = null;
    for (const left of h.fingers.values()) {
      aim(left.x, left.y); h.action$.set('Tilt');
    }
  };
  const card = cards[index];
  <View class="binder">
    <View class="binder-mast"><Text class="wordmark">Holo Cards</Text></View>
    <View class={AFFINITY_CLASS[card.affinity]} testID="card-stage"
      onLayout={({ nativeEvent: { layout: e } }) => { if (e.width && e.height) { h.stageWidth = e.width; h.stageHeight = e.height; } }}
      onPointerDown={down} onPointerMove={move} onPointerUp={e => end(e, false)} onPointerCancel={e => end(e, true)}>
      <View class="playing-card" testID="card-print" accessibilityRole="img" accessibilityLabel={back ? 'Card back' : card.name + ' card front'} style={{ transform: h.face$ }}
        onLayout={({ nativeEvent: { layout: e } }) => { if (e.width && e.height) { h.width = e.width; h.height = e.height; } }}>
        @for (const tile of h.tiles; key tile.i) {
          <PrintedTile h={h} tile={tile} card={card} back={back} />
        }
      </View>
      <View class="card-hud"><Text class="metric">{back ? 'Back' : 'Front'} · {h.zoom$}</Text><Text class="metric">{h.action$}</Text><Text class="metric">{h.fps$} FPS</Text></View>
      <TouchTrace trace={h.trace} />
    </View>
    <View class="details">
      <View class="caption"><Text class="series">{`${SET} · ${RARITY[card.rarity].label}`}</Text><Text class="serial">{serial(card)}</Text></View>
      <View class="name-row"><Text accessibilityRole="heading" class="pack-heading">{card.name}</Text><Pressable class="turn" onPress={flip}>Flip ↻</Pressable></View>
      <Text class="hint">Drag to tilt. Swipe from one side edge to the other to flip. Pinch and twist to zoom and rotate. Double-tap to reset.</Text>
      <View class="binder-picks">
        @for (const [i, item] of cards.entries(); key item.id) {
          <BinderPick item={item} index={i} selected={i === index} choose={choose} />
        }
      </View>
      <View class="binder-row">
        <View class="dex">
          @for (const c of CREATURES; key c.id) {
            <View class={seen.has(c.id) ? 'dex-slot seen' : 'dex-slot'}
              style={{ backgroundColor: seen.has(c.id) ? AFFINITY[c.affinity].color : '#2a2530' }} />
          }
        </View>
        <Text class="dex-count">{`${seen.size} / ${CREATURES.length} collected`}</Text>
        <Pressable class="turn replay" onPress={onPack}>New pack ↺</Pressable>
      </View>
      <Credit />
    </View>
  </View>
}

export function App() @{
  const [room, setRoom] = useState('pack');
  const [binder, setBinder] = useState(createBinder);
  const open = () => {
    setBinder(drawForBinder(binder, Math.random));
    setRoom('cards');
  };
  @if (room === 'pack') { <Pack onOpen={open} /> }
  @else { <HoloCards cards={binder.cards} seen={binder.seen} onPack={() => setRoom('pack')} /> }
}
