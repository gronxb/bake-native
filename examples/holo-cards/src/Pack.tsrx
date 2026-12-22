import { useEffect, useState } from 'octane';
import { createScope } from 'octane/signals';
import { Image, Pressable, Text, View, transform } from '@bake-native/octane';
import { TouchTrace, makeTrace$, traceDown, traceMove, traceUp, drawTrace } from './TouchTrace.tsrx';
import seal from './cards/seal.jpg';
import sleeve from './cards/sleeve.webp';
import { Credit } from './Credit.tsrx';
import { deck } from './deck.js';

const clamp = n => Math.max(0, Math.min(1, n));

function makePack$() {
  const scope = createScope({ scopeKey: 'foil-pack' });
  const pose$ = () => scope.signal$(null, transform());
  return { trace: makeTrace$(scope), box: { x: 0, y: 0, width: 250, height: 350 },
    phase: 'sealed', grip: null, tear: 0, lift: 0, direction: 1,
    strips: Array.from({ length: 14 }, (_, i) => ({ i, pose$: pose$() })),
    sparks: Array.from({ length: 12 }, (_, i) => ({ i, pose$: scope.signal$(null, transform().scale(0)) })),
    pouch$: pose$(), lining$: pose$(), stack$: pose$(), lastCard$: pose$(),
    card$: scope.signal$(null, transform().scale(.88)), gleam$: scope.signal$(null, transform().scale(0)),
    gloss$: pose$(), progress$: scope.signal$(null, '0%') };
}

export function Pack({ onOpen }) @{
  const [pack] = useState(makePack$);
  const [phase, setPhase] = useState('sealed');
  const advance = next => { pack.phase = next; setPhase(next); pack.progress$.set('0%'); };
  useEffect(() => {
    let raf, last, tear = 0, lift = 0, release = 0, flight = 0;
    const frame = time => {
      const dt = last === undefined ? 0 : Math.min(.08, (time - last) / 1000); last = time;
      const follow = 1 - Math.exp(-dt * (pack.grip ? 28 : 12));
      tear += (pack.tear - tear) * follow;
      lift += (pack.lift - lift) * follow;
      const { width, height } = pack.box;
      release = clamp(release + (pack.phase === 'sealed' ? 0 : dt * 2.8));
      flight = clamp(flight + (pack.phase === 'drawing' ? dt * 1.55 : 0));
      const settle = flight * flight * (3 - 2 * flight);
      const sign = pack.direction;
      if (tear > .001 || pack.tear > 0) {
        for (const strip of pack.strips) {
          // Wrap the freed foil around a moving cylinder while the unbroken seal stays attached.
          const home = (strip.i + .5) / pack.strips.length;
          const fromEdge = sign > 0 ? home : 1 - home;
          const freed = Math.max(0, tear - fromEdge);
          const bend = freed / .32;
          const dx = sign * width * (freed - .32 * Math.sin(bend) + release * release * .8);
          const dy = -width * (.21 * (1 - Math.cos(bend)) + release * .93);
          strip.pose$.set(transform().translate(dx, dy).rotate(sign * (bend * 32 + 30 * release))
            .scale(Math.max(.08, Math.abs(Math.cos(bend))), 1));
        }
      }
      const open = release * (2 - release);
      const drop = height * (.11 * open + .82 * lift + .4 * settle);
      pack.pouch$.set(transform().translate(-width * .07 * lift, drop).rotate(-7 * lift));
      pack.lining$.set(transform().translate(-width * .07 * lift, drop - height * .045 * open).rotate(-7 * lift));
      pack.stack$.set(transform().translate(-width * .06 * open, height * (.09 - .12 * open + 1.45 * settle)).rotate(-5 * open).scale(.86));
      pack.lastCard$.set(transform().translate(width * .055 * open, height * (.09 - .10 * open + 1.48 * settle)).rotate(5 * open).scale(.86));
      pack.card$.set(transform().translate(0, height * ((.09 - .24 * open - .16 * lift) * (1 - settle) + .01 * settle))
        .rotate(-3.4 * open * (1 - settle)).scale(.88 + .12 * lift + .315 * settle));
      if (flight > 0) {
        const pulse = Math.sin(Math.PI * flight);
        pack.gleam$.set(transform().translate(width * (flight - .5) * 1.7, 0).rotate(-21).scale(pulse, 1));
        for (const spark of pack.sparks) {
          const angle = (spark.i + .3) * Math.PI * 2 / pack.sparks.length;
          const reach = .28 + flight * (.42 + (spark.i % 3) * .05);
          spark.pose$.set(transform().translate(Math.cos(angle) * width * reach, Math.sin(angle) * height * reach)
            .rotate(45 + flight * 67).scale(pulse * (1 - flight) * (1 + (spark.i % 3) * .28)));
        }
      }
      pack.gloss$.set(transform().translate(Math.sin(time * .00115) * width * .63, 0).rotate(16));
      drawTrace(pack.trace);
      if (pack.phase === 'drawing' && flight >= 1) { onOpen(); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const finish = () => {
    if (pack.phase === 'sealed') { pack.tear = 1; advance('open'); }
    else if (pack.phase === 'open') { pack.lift = 1; advance('drawing'); }
  };
  const down = e => {
    if (pack.phase === 'drawing') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    traceDown(pack.trace, e);
    if (pack.grip) return;
    const stage = pack.trace.box;
    const height = stage.height * .76, width = height * .7;
    const x = stage.x + (stage.width - width) / 2, y = stage.y + (stage.height - height) / 2;
    pack.box = { width, height };
    const nx = (e.clientX - x) / width, ny = (e.clientY - y) / height;
    if (nx < -.07 || nx > 1.07) return;
    if (pack.phase === 'sealed') {
      if (ny < -.10 || ny > .26) return;
      if (pack.tear === 0) pack.direction = nx <= .5 ? 1 : -1;
    } else if (ny < -.18 || ny > .72) return;
    pack.grip = { id: e.pointerId, x: e.clientX, y: e.clientY, base: pack.tear };
  };
  const move = e => {
    traceMove(pack.trace, e);
    const grip = pack.grip;
    if (!grip || grip.id !== e.pointerId) return;
    if (pack.phase === 'sealed') {
      pack.tear = clamp(grip.base + pack.direction * (e.clientX - grip.x) / (pack.box.width * .68));
      pack.progress$.set(Math.round(pack.tear * 100) + '%');
    } else {
      pack.lift = clamp((grip.y - e.clientY) / (pack.box.height * .32));
      pack.progress$.set(Math.round(pack.lift * 100) + '%');
    }
  };
  const end = (e, cancelled) => {
    if (!cancelled) move(e);
    traceUp(pack.trace, e);
    const grip = pack.grip;
    if (!grip || grip.id !== e.pointerId) return;
    pack.grip = null;
    if (pack.phase === 'sealed' && cancelled) pack.tear = grip.base;
    if (!cancelled && (pack.phase === 'sealed' ? pack.tear : pack.lift) >= .9) finish();
    else {
      if (pack.phase === 'open') pack.lift = 0;
      pack.progress$.set(Math.round((pack.phase === 'sealed' ? pack.tear : pack.lift) * 100) + '%');
    }
  };
  <View class="binder">
    <View class="binder-mast"><Text class="wordmark">Holo Cards</Text></View>
    <View class="card-room pack-stage" testID="pack-stage"
      onPointerDown={down} onPointerMove={move} onPointerUp={e => end(e, false)} onPointerCancel={e => end(e, true)}>
      <View class="pack-shell" onLayout={({ nativeEvent: { layout: e } }) => { if (e.width && e.height) pack.box = { width: e.width, height: e.height }; }}>
        <Image class="packed-card" source={deck.back} alt="" style={{ transform: pack.lastCard$ }} />
        <Image class="packed-card" source={deck.back} alt="" style={{ transform: pack.stack$ }} />
        <View class="packed-card lifted" style={{ transform: pack.card$ }}>
          <Image class="pack-print" source={deck.back} alt="" /><View class="reveal-glint" style={{ transform: pack.gleam$ }} />
        </View>
        <View class="pouch lining" style={{ transform: pack.lining$ }} />
        <View class="pouch" style={{ transform: pack.pouch$ }}>
          <Image class="pack-print" source={sleeve} alt="" /><View class="pack-gloss" style={{ transform: pack.gloss$ }} />
        </View>
        @for (const strip of pack.strips; key strip.i) {
          <SealStrip strip={strip} count={pack.strips.length} />
        }
        @for (const spark of pack.sparks; key spark.i) {
          <View class="burst-spark" style={{ transform: spark.pose$ }}><View class="ray-v" /><View class="ray-h" /></View>
        }
      </View>
      <View class="card-hud"><Text class="metric">{phase === 'sealed' ? 'Sealed' : phase === 'open' ? 'Opened' : 'Drawing'}</Text><Text class="metric">{pack.progress$}</Text></View>
      <TouchTrace trace={pack.trace} />
    </View>
    <View class="details">
      <View class="caption"><Text class="series">PRISMATIC COLLECTION</Text><Text class="serial">5 CARDS</Text></View>
      <View class="name-row"><Text accessibilityRole="heading" class="pack-heading">{phase === 'sealed' ? 'Holo pack' : 'Open pack'}</Text>
        <Pressable class="turn" onPress={finish}>{phase === 'sealed' ? 'Tear seal' : 'Draw cards'}</Pressable></View>
      <Text class="hint">{phase === 'sealed' ? 'Drag across the silver seal at the top, starting from either end.' : 'Hold the exposed card and pull it up out of the wrapper.'}</Text>
      <Credit />
    </View>
  </View>
}

function SealStrip(props) @{
  const strip = props.strip;
  <View class="seal-strip" style={{ left: (100 * strip.i / props.count) + '%', transform: strip.pose$ }}>
    <Image class="strip-print" source={seal} alt="" style={{ left: (-100 * strip.i) + '%' }} />
  </View>
}
