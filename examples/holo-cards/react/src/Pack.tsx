import { useEffect, useState, type PointerEvent } from 'react';
import { Image, Pressable, Text, StyleSheet, View, transform, type LayoutChangeEvent } from '@bake-native/react';
import { TouchTrace, makeTrace, traceDown, traceMove, traceUp, drawTrace } from './TouchTrace';
import { Cell, Live, Pose } from './views';
import { Credit } from './Credit';
import { deck } from './deck';
import seal from './cards/seal.jpg';
import sleeve from './cards/sleeve.webp';

// The sealed foil pack of ../../src/Pack.tsrx: tear the seal, pull the card out.

const clamp = (n: number) => Math.max(0, Math.min(1, n));
type Phase = 'sealed' | 'open' | 'drawing';

function makePack() {
  return {
    trace: makeTrace(),
    box: { width: 250, height: 350 },
    phase: 'sealed' as Phase,
    grip: null as null | { id: number; x: number; y: number; base: number },
    tear: 0,
    lift: 0,
    direction: 1,
    strips: Array.from({ length: 14 }, (_, i) => ({ i, pose: new Pose() })),
    sparks: Array.from({ length: 12 }, (_, i) => ({ i, pose: new Pose() })),
    pouch: new Pose(),
    lining: new Pose(),
    stack: new Pose(),
    lastCard: new Pose(),
    card: new Pose(),
    gleam: new Pose(),
    gloss: new Pose(),
    progress: new Cell('0%'),
  };
}

// The pack's moving parts are Views (their transforms are written each frame). A View's defaults
// come before the class rules, so the position from ../../src/styles.css is repeated inline. The
// first frame shows what the Octane original's signals start at.
const styles = StyleSheet.create({
  absolute: { position: 'absolute' },
  packed: { position: 'absolute', overflow: 'hidden' },
  lifted: { position: 'absolute', overflow: 'hidden', transform: 'scale(0.88)' },
  unseen: { position: 'absolute', transform: 'scale(0)' },
});

export function Pack({ onOpen }: { onOpen: () => void }) {
  const [pack] = useState(makePack);
  const [phase, setPhase] = useState<Phase>('sealed');
  const advance = (next: Phase) => {
    pack.phase = next;
    setPhase(next);
    pack.progress.set('0%');
  };
  useEffect(() => {
    let raf = 0,
      last: number | undefined,
      tear = 0,
      lift = 0,
      release = 0,
      flight = 0;
    const frame = (time: number) => {
      const dt = last === undefined ? 0 : Math.min(0.08, (time - last) / 1000);
      last = time;
      const follow = 1 - Math.exp(-dt * (pack.grip ? 28 : 12));
      tear += (pack.tear - tear) * follow;
      lift += (pack.lift - lift) * follow;
      const { width, height } = pack.box;
      release = clamp(release + (pack.phase === 'sealed' ? 0 : dt * 2.8));
      flight = clamp(flight + (pack.phase === 'drawing' ? dt * 1.55 : 0));
      const settle = flight * flight * (3 - 2 * flight);
      const sign = pack.direction;
      if (tear > 0.001 || pack.tear > 0) {
        for (const strip of pack.strips) {
          // Wrap the freed foil around a moving cylinder while the unbroken seal stays attached.
          const home = (strip.i + 0.5) / pack.strips.length;
          const fromEdge = sign > 0 ? home : 1 - home;
          const freed = Math.max(0, tear - fromEdge);
          const bend = freed / 0.32;
          const dx = sign * width * (freed - 0.32 * Math.sin(bend) + release * release * 0.8);
          const dy = -width * (0.21 * (1 - Math.cos(bend)) + release * 0.93);
          strip.pose.set(
            transform()
              .translate(dx, dy)
              .rotate(sign * (bend * 32 + 30 * release))
              .scale(Math.max(0.08, Math.abs(Math.cos(bend))), 1),
          );
        }
      }
      const open = release * (2 - release);
      const drop = height * (0.11 * open + 0.82 * lift + 0.4 * settle);
      pack.pouch.set(
        transform()
          .translate(-width * 0.07 * lift, drop)
          .rotate(-7 * lift),
      );
      pack.lining.set(
        transform()
          .translate(-width * 0.07 * lift, drop - height * 0.045 * open)
          .rotate(-7 * lift),
      );
      pack.stack.set(
        transform()
          .translate(-width * 0.06 * open, height * (0.09 - 0.12 * open + 1.45 * settle))
          .rotate(-5 * open)
          .scale(0.86),
      );
      pack.lastCard.set(
        transform()
          .translate(width * 0.055 * open, height * (0.09 - 0.1 * open + 1.48 * settle))
          .rotate(5 * open)
          .scale(0.86),
      );
      pack.card.set(
        transform()
          .translate(0, height * ((0.09 - 0.24 * open - 0.16 * lift) * (1 - settle) + 0.01 * settle))
          .rotate(-3.4 * open * (1 - settle))
          .scale(0.88 + 0.12 * lift + 0.315 * settle),
      );
      if (flight > 0) {
        const pulse = Math.sin(Math.PI * flight);
        pack.gleam.set(
          transform()
            .translate(width * (flight - 0.5) * 1.7, 0)
            .rotate(-21)
            .scale(pulse, 1),
        );
        for (const spark of pack.sparks) {
          const angle = ((spark.i + 0.3) * Math.PI * 2) / pack.sparks.length;
          const reach = 0.28 + flight * (0.42 + (spark.i % 3) * 0.05);
          spark.pose.set(
            transform()
              .translate(Math.cos(angle) * width * reach, Math.sin(angle) * height * reach)
              .rotate(45 + flight * 67)
              .scale(pulse * (1 - flight) * (1 + (spark.i % 3) * 0.28)),
          );
        }
      }
      pack.gloss.set(
        transform()
          .translate(Math.sin(time * 0.00115) * width * 0.63, 0)
          .rotate(16),
      );
      drawTrace(pack.trace);
      if (pack.phase === 'drawing' && flight >= 1) {
        onOpen();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const finish = () => {
    if (pack.phase === 'sealed') {
      pack.tear = 1;
      advance('open');
    } else if (pack.phase === 'open') {
      pack.lift = 1;
      advance('drawing');
    }
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (pack.phase === 'drawing') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    traceDown(pack.trace, e);
    if (pack.grip) return;
    const stage = pack.trace.box;
    const height = stage.height * 0.76,
      width = height * 0.7;
    const x = stage.x + (stage.width - width) / 2,
      y = stage.y + (stage.height - height) / 2;
    pack.box = { width, height };
    const nx = (e.clientX - x) / width,
      ny = (e.clientY - y) / height;
    if (nx < -0.07 || nx > 1.07) return;
    if (pack.phase === 'sealed') {
      if (ny < -0.1 || ny > 0.26) return;
      if (pack.tear === 0) pack.direction = nx <= 0.5 ? 1 : -1;
    } else if (ny < -0.18 || ny > 0.72) return;
    pack.grip = { id: e.pointerId, x: e.clientX, y: e.clientY, base: pack.tear };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    traceMove(pack.trace, e);
    const grip = pack.grip;
    if (!grip || grip.id !== e.pointerId) return;
    if (pack.phase === 'sealed') {
      pack.tear = clamp(grip.base + (pack.direction * (e.clientX - grip.x)) / (pack.box.width * 0.68));
      pack.progress.set(Math.round(pack.tear * 100) + '%');
    } else {
      pack.lift = clamp((grip.y - e.clientY) / (pack.box.height * 0.32));
      pack.progress.set(Math.round(pack.lift * 100) + '%');
    }
  };
  const end = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!cancelled) move(e);
    traceUp(pack.trace, e);
    const grip = pack.grip;
    if (!grip || grip.id !== e.pointerId) return;
    pack.grip = null;
    if (pack.phase === 'sealed' && cancelled) pack.tear = grip.base;
    if (!cancelled && (pack.phase === 'sealed' ? pack.tear : pack.lift) >= 0.9) finish();
    else {
      if (pack.phase === 'open') pack.lift = 0;
      pack.progress.set(Math.round((pack.phase === 'sealed' ? pack.tear : pack.lift) * 100) + '%');
    }
  };
  const layout = ({
    nativeEvent: {
      layout: { width, height },
    },
  }: LayoutChangeEvent) => {
    if (width && height) pack.box = { width, height };
  };
  return (
    <View className="binder">
      <View className="binder-mast">
        <Text className="wordmark">Holo Cards</Text>
      </View>
      <View
        className="card-room pack-stage"
        testID="pack-stage"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => end(e, false)}
        onPointerCancel={(e) => end(e, true)}
      >
        <View className="pack-shell" onLayout={layout}>
          <View className="packed-card" ref={pack.lastCard.ref()} style={styles.packed}>
            <Image className="pack-print" source={deck.back} alt="" />
          </View>
          <View className="packed-card" ref={pack.stack.ref()} style={styles.packed}>
            <Image className="pack-print" source={deck.back} alt="" />
          </View>
          <View className="packed-card lifted" ref={pack.card.ref()} style={styles.lifted}>
            <Image className="pack-print" source={deck.back} alt="" />
            <View className="reveal-glint" ref={pack.gleam.ref()} style={styles.unseen} />
          </View>
          <View className="pouch lining" ref={pack.lining.ref()} style={styles.absolute} />
          <View className="pouch" ref={pack.pouch.ref()} style={styles.absolute}>
            <Image className="pack-print" source={sleeve} alt="" />
            <View className="pack-gloss" ref={pack.gloss.ref()} style={styles.absolute} />
          </View>
          {pack.strips.map((strip) => (
            <View
              key={strip.i}
              className="seal-strip"
              ref={strip.pose.ref()}
              style={{ position: 'absolute', left: `${(100 * strip.i) / 14}%` }}
            >
              <Image className="strip-print" source={seal} alt="" style={{ left: `${-100 * strip.i}%` }} />
            </View>
          ))}
          {pack.sparks.map((spark) => (
            <View key={spark.i} className="burst-spark" ref={spark.pose.ref()} style={styles.unseen}>
              <View className="ray-v" />
              <View className="ray-h" />
            </View>
          ))}
        </View>
        <View className="card-hud">
          <Text className="metric">{phase === 'sealed' ? 'Sealed' : phase === 'open' ? 'Opened' : 'Drawing'}</Text>
          <View className="metric">
            <Live cell={pack.progress} />
          </View>
        </View>
        <TouchTrace trace={pack.trace} />
      </View>
      <View className="details">
        <View className="caption">
          <Text className="series">PRISMATIC COLLECTION</Text>
          <Text className="serial">5 CARDS</Text>
        </View>
        <View className="name-row">
          <Text accessibilityRole="heading" className="pack-heading">{phase === 'sealed' ? 'Holo pack' : 'Open pack'}</Text>
          <Pressable className="turn" onPress={finish}>
            {phase === 'sealed' ? 'Tear seal' : 'Draw cards'}
          </Pressable>
        </View>
        <Text className="hint">
          {phase === 'sealed'
            ? 'Drag across the silver seal at the top, starting from either end.'
            : 'Hold the exposed card and pull it up out of the wrapper.'}
        </Text>
        <Credit />
      </View>
    </View>
  );
}
