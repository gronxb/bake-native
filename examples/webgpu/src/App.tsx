import { CustomView, Pressable, Text, View } from '@bake-native/react';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { launchClock } from './clock';
import { feedback } from './feedback';
import { frames } from './frames';
import { active, look, player, type Player } from './game';
import './style.css';

function hud(p: Player) {
  const boss = p.enemies.find((e) => e.boss);
  const danger = p.enemies.some((e) => e.hp && e.attack <= 0.85 && Math.hypot(e.lockX - p.x, e.lockZ - p.z) <= 1.3);
  return {
    phase: p.phase,
    wave: p.wave,
    remaining: p.enemies.filter((e) => e.hp).length,
    bearing: (360 - Math.round((p.yaw * 180) / Math.PI)) % 360,
    score: p.score,
    shield: p.shield,
    heat: Math.floor(p.heat / 10),
    hit: !!p.hit,
    hurt: !!p.hurt,
    combo: p.combo,
    boss: boss?.hp ?? 0,
    dash: Math.ceil(p.dash * 2) / 2,
    notice: p.transition
      ? 'SECTOR CLEAR'
      : danger
        ? 'EVADE'
        : p.jammed
          ? 'COOLING'
          : p.phase === 'ready'
            ? 'FIRE TO ENGAGE'
            : '',
  };
}

/** `clock`: a test's slower game clock (src/clock.ts); the web reads it from the query instead. */
export default function App({ clock = '' }: { clock?: string } = {}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The Canvas custom view forwards its GPU element handle through the native host ref.
  const attachCanvas = useCallback((element: unknown) => {
    canvas.current = element as HTMLCanvasElement | null;
  }, []);
  const [p] = useState(player);
  const loop = useRef<ReturnType<typeof frames> | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [ui, setUi] = useState(() => hud(p));
  const [status, setStatus] = useState('Loading');
  const enabled = status === '' && active(p);
  function release() {
    loop.current?.release();
    drag.current = null;
    stick.current = null;
    setKnob({ x: 0, y: 0 });
  }
  function pause() {
    release();
    if (p.phase === 'lost' || p.phase === 'won') Object.assign(p, player());
    else p.phase = p.phase === 'paused' ? 'playing' : 'paused';
    setUi(hud(p));
    loop.current?.wake();
  }
  useEffect(() => {
    let closed = false;
    let view: Awaited<ReturnType<typeof import('./arena').arena>> | undefined;
    const resize = () => {
      view?.resize();
      loop.current?.wake();
    };
    // Read after the first commit: the baked first screen renders without the host's props.
    const rate = launchClock(clock, import.meta.env.BAKE_TARGET === 'web' ? (globalThis.location?.search ?? '') : '');
    function fail(error: unknown) {
      if (!closed) setStatus(String(error));
    }
    import('./arena')
      .then(async (module) => {
        if (closed) return;
        const next = await module.arena(canvas.current!);
        if (closed) {
          next.dispose();
          return;
        }
        view = next;
        let last = hud(p);
        loop.current = frames(
          p,
          (state) => {
            try {
              next.draw(state);
            } catch (error) {
              state.phase = 'paused';
              fail(error);
              return;
            }
            const u = hud(state);
            if ((Object.keys(u) as (keyof typeof u)[]).some((k) => u[k] !== last[k])) {
              last = u;
              setUi(u);
            }
          },
          feedback,
          rate,
        );
        if (typeof visualViewport !== 'undefined') visualViewport?.addEventListener('resize', resize);
        setStatus('');
        loop.current.wake();
      })
      .catch(fail);
    return () => {
      closed = true;
      if (typeof visualViewport !== 'undefined') visualViewport?.removeEventListener('resize', resize);
      loop.current?.stop();
      loop.current = null;
      view?.dispose();
    };
  }, [p, clock]);

  function down(e: PointerEvent<Element>) {
    if (!enabled || drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function aim(e: PointerEvent<Element>) {
    const last = drag.current;
    if (!last || last.id !== e.pointerId) return;
    look(p, e.clientX - last.x, e.clientY - last.y);
    last.x = e.clientX;
    last.y = e.clientY;
    loop.current?.wake();
  }
  function up(e: PointerEvent<Element>) {
    if (drag.current?.id !== e.pointerId) return;
    if (e.type === 'pointerup') aim(e);
    drag.current = null;
    loop.current?.trigger(false);
  }
  function steer(e: PointerEvent<Element>) {
    const s = stick.current,
      l = loop.current;
    if (!s || s.id !== e.pointerId || !l) return;
    const x = e.clientX - s.x,
      y = e.clientY - s.y;
    const length = Math.max(30, Math.hypot(x, y));
    l.stick.x = x / length;
    l.stick.y = -y / length;
    setKnob({ x: l.stick.x * 26, y: -l.stick.y * 26 });
    l.wake();
  }
  function center(e: PointerEvent<Element>) {
    if (stick.current?.id !== e.pointerId) return;
    stick.current = null;
    if (loop.current) {
      loop.current.stick.x = 0;
      loop.current.stick.y = 0;
    }
    setKnob({ x: 0, y: 0 });
  }
  function shoot() {
    loop.current?.trigger(true);
    setUi(hud(p));
  }
  const paused = ui.phase === 'paused';
  return (
    <View role="main" className="game"
      tabIndex={0}
      onKeyDown={(e) => {
        const key = (e.key ?? '').toLowerCase(),
          l = loop.current;
        if (!l || ('repeat' in e && e.repeat)) return;
        if (key === 'escape' && (enabled || paused)) {
          pause();
          return;
        }
        if (!enabled) return;
        if (['w', 'a', 's', 'd'].includes(key)) {
          l.keys.add(key);
          l.wake();
        }
        if (key === ' ') {
          e.preventDefault?.();
          shoot();
        }
        if (key === 'shift') l.dash();
      }}
      onKeyUp={(e) => {
        loop.current?.keys.delete((e.key ?? '').toLowerCase());
        if (e.key === ' ') loop.current?.trigger(false);
      }}
      onBlur={() => {
        loop.current?.keys.clear();
        loop.current?.trigger(false);
      }}
    >
      <View
        className="world"
        onPointerDown={(e) => {
          down(e);
          if (enabled && e.pointerType === 'mouse') shoot();
        }}
        onPointerMove={aim}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {import.meta.env.BAKE_TARGET === 'web' ? (
          <canvas className="arena" ref={canvas} width={360} height={640} data-testid="arena" aria-label="Arena" />
        ) : (
          <CustomView className="arena" customTypeId={6} ref={attachCanvas} testID="arena" accessibilityLabel="Arena" />
        )}
      </View>
      <View className={ui.hurt ? 'glass hurt' : 'glass'}>
        <View role="banner" className="header">
          <View className="identity">
            <Text className="small">ORBIT / EXPERIMENTAL</Text>
            <Text className="strong">Hold the pass</Text>
            <Text className="objective">
              WAVE 0{ui.wave} / 03 · {ui.remaining} LEFT
            </Text>
          </View>
          <View className="readout">
            <Text className="small">SCORE</Text>
            <Text className="strong">{String(ui.score).padStart(6, '0')}</Text>
          </View>
        </View>
        <View className="mission">
          <View className="compass">
            <Text className="caption">{(ui.bearing + 330) % 360}</Text>
            <View className="tick" />
            <View className="tick tall" />
            <View className="tick" />
            <Text className="strong">{String(ui.bearing).padStart(3, '0')}°</Text>
            <View className="tick" />
            <View className="tick tall" />
            <View className="tick" />
            <Text className="caption">{(ui.bearing + 30) % 360}</Text>
          </View>
          {ui.boss > 0 && (
            <View className="boss">
              <Text className="caption">WARDEN</Text>
              <View className="rail">
              <View className="fill" style={{ width: `${(ui.boss / 12) * 100}%` }} />
              </View>
            </View>
          )}
          {ui.combo > 1 && <Text className="combo">×{ui.combo} CHAIN</Text>}
        </View>
        {ui.notice !== '' && !status && (
          <View className="prompt">
            <Text className={ui.notice === 'EVADE' ? 'notice alert' : 'notice'}>{ui.notice}</Text>
          </View>
        )}
        <View className={ui.hit ? 'cross hit' : 'cross'}>
          <View className="bar dot" />
          <View className="bar l" />
          <View className="bar r" />
          <View className="bar u" />
          <View className="bar b" />
        </View>
        <View className="vitals">
          <View className="stat">
            <View className="meter">
              <Text className="caption">SHIELD</Text>
              <Text className="strong">{ui.shield}</Text>
            </View>
            <View className="rail">
              <View className="fill" style={{ width: `${ui.shield}%` }} />
            </View>
          </View>
          <View className="stat pulse">
            <View className="meter">
              <Text className="caption">HEAT</Text>
              <Text className="strong">{ui.heat * 10}</Text>
            </View>
            <View className="rail">
              <View className="fill" style={{ width: `${ui.heat * 10}%` }} />
            </View>
          </View>
        </View>
      </View>
      <Pressable className="control pause" aria-label="Pause" disabled={!enabled} onPress={pause}>
        <View className="pauseBar" />
        <View className="pauseBar" />
      </Pressable>
      <View
        className="stick"
        testID="move"
        onPointerDown={(e) => {
          if (!enabled || stick.current) return;
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.setPointerCapture(e.pointerId);
          stick.current = { id: e.pointerId, x: r.left + r.width / 2, y: r.top + r.height / 2 };
          steer(e);
        }}
        onPointerMove={steer}
        onPointerUp={center}
        onPointerCancel={center}
      >
        <View className="knob" style={{ left: 27 + knob.x, top: 27 + knob.y }} />
      </View>
      <Pressable
        className="control dash"
        disabled={!enabled || ui.dash > 0}
        aria-label="Dash"
        onPress={() => loop.current?.dash()}
      >
        {ui.dash || 'DASH'}
      </Pressable>
      <Pressable
        className="fire"
        testID="fire"
        disabled={!enabled}
        aria-label="Fire"
        onPointerDown={(e) => {
          if (!enabled) return;
          down(e);
          shoot();
        }}
        onPointerMove={aim}
        onPointerUp={(e) => {
          up(e);
          loop.current?.trigger(false);
        }}
        onPointerCancel={(e) => {
          up(e);
          loop.current?.trigger(false);
        }}
        onPress={() => {
          if (p.phase === 'ready') {
            shoot();
            loop.current?.trigger(false);
          }
        }}
      >
        <View className="fireCore">
          <View className="fireDot">
            <View className="center" />
          </View>
        </View>
      </Pressable>
      {!!status && (
        <View className="overlay">
          <Text className="strong">{status}</Text>
        </View>
      )}
      {!active(p) && !status && (
        <View className="overlay">
          <Text className="wave">ORBIT / WAVE 0{ui.wave}</Text>
          <Text className="strong">{paused ? 'PAUSED' : ui.phase === 'won' ? 'SECTOR SECURE' : 'SIGNAL LOST'}</Text>
          <Text className="caption">{paused ? 'Drag to aim · Hold fire · Dash to evade' : 'Score ' + ui.score}</Text>
          {paused && <Text className="caption">WASD · Space · Shift</Text>}
          <Pressable className="control resume" onPress={pause}>
            {paused ? 'Resume' : 'Replay'}
          </Pressable>
        </View>
      )}
    </View>
  );
}
