import { useEffect, useRef, useState, type PointerEvent } from 'react';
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

  function down(e: PointerEvent<HTMLElement>) {
    if (!enabled || drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function aim(e: PointerEvent<HTMLElement>) {
    const last = drag.current;
    if (!last || last.id !== e.pointerId) return;
    look(p, e.clientX - last.x, e.clientY - last.y);
    last.x = e.clientX;
    last.y = e.clientY;
    loop.current?.wake();
  }
  function up(e: PointerEvent<HTMLElement>) {
    if (drag.current?.id !== e.pointerId) return;
    if (e.type === 'pointerup') aim(e);
    drag.current = null;
    loop.current?.trigger(false);
  }
  function steer(e: PointerEvent<HTMLDivElement>) {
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
  function center(e: PointerEvent<HTMLDivElement>) {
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
    <main
      tabIndex={0}
      onKeyDown={(e) => {
        const key = e.key.toLowerCase(),
          l = loop.current;
        if (!l || e.repeat) return;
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
          e.preventDefault();
          shoot();
        }
        if (key === 'shift') l.dash();
      }}
      onKeyUp={(e) => {
        loop.current?.keys.delete(e.key.toLowerCase());
        if (e.key === ' ') loop.current?.trigger(false);
      }}
      onBlur={() => {
        loop.current?.keys.clear();
        loop.current?.trigger(false);
      }}
    >
      <div
        className="world"
        onPointerDown={(e) => {
          down(e);
          if (enabled && e.pointerType === 'mouse') shoot();
        }}
        onPointerMove={aim}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <canvas ref={canvas} width={360} height={640} data-testid="arena" aria-label="Arena" />
      </div>
      <div className={ui.hurt ? 'glass hurt' : 'glass'}>
        <header>
          <div className="identity">
            <span className="small">ORBIT / EXPERIMENTAL</span>
            <strong>Hold the pass</strong>
            <span className="objective">
              WAVE 0{ui.wave} / 03 · {ui.remaining} LEFT
            </span>
          </div>
          <div className="readout">
            <span className="small">SCORE</span>
            <strong>{String(ui.score).padStart(6, '0')}</strong>
          </div>
        </header>
        <div className="mission">
          <div className="compass">
            <span>{(ui.bearing + 330) % 360}</span>
            <div />
            <div />
            <div />
            <strong>{String(ui.bearing).padStart(3, '0')}°</strong>
            <div />
            <div />
            <div />
            <span>{(ui.bearing + 30) % 360}</span>
          </div>
          {ui.boss > 0 && (
            <div className="boss">
              <span>WARDEN</span>
              <div className="rail">
                <div style={{ width: (ui.boss / 12) * 100 + '%' }} />
              </div>
            </div>
          )}
          {ui.combo > 1 && <span className="combo">×{ui.combo} CHAIN</span>}
        </div>
        {ui.notice !== '' && !status && (
          <div className="prompt">
            <span className={ui.notice === 'EVADE' ? 'notice alert' : 'notice'}>{ui.notice}</span>
          </div>
        )}
        <div className={ui.hit ? 'cross hit' : 'cross'}>
          <div className="dot" />
          <div className="l" />
          <div className="r" />
          <div className="u" />
          <div className="b" />
        </div>
        <div className="vitals">
          <div className="stat">
            <div className="meter">
              <span>SHIELD</span>
              <strong>{ui.shield}</strong>
            </div>
            <div className="rail">
              <div style={{ width: ui.shield + '%' }} />
            </div>
          </div>
          <div className="stat pulse">
            <div className="meter">
              <span>HEAT</span>
              <strong>{ui.heat * 10}</strong>
            </div>
            <div className="rail">
              <div style={{ width: ui.heat * 10 + '%' }} />
            </div>
          </div>
        </div>
      </div>
      <button className="pause" aria-label="Pause" disabled={!enabled} onClick={pause}>
        <div />
        <div />
      </button>
      <div
        className="stick"
        data-testid="move"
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
        <div className="knob" style={{ left: 27 + knob.x, top: 27 + knob.y }} />
      </div>
      <button
        className="dash"
        disabled={!enabled || ui.dash > 0}
        aria-label="Dash"
        onClick={() => loop.current?.dash()}
      >
        {ui.dash || 'DASH'}
      </button>
      <button
        className="fire"
        data-testid="fire"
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
        onClick={() => {
          if (p.phase === 'ready') {
            shoot();
            loop.current?.trigger(false);
          }
        }}
      >
        <div className="fireCore">
          <div className="fireDot">
            <div />
          </div>
        </div>
      </button>
      {!!status && (
        <div className="overlay">
          <strong>{status}</strong>
        </div>
      )}
      {!active(p) && !status && (
        <div className="overlay">
          <span className="wave">ORBIT / WAVE 0{ui.wave}</span>
          <strong>{paused ? 'PAUSED' : ui.phase === 'won' ? 'SECTOR SECURE' : 'SIGNAL LOST'}</strong>
          <span>{paused ? 'Drag to aim · Hold fire · Dash to evade' : 'Score ' + ui.score}</span>
          {paused && <span>WASD · Space · Shift</span>}
          <button className="resume" onClick={pause}>
            {paused ? 'Resume' : 'Replay'}
          </button>
        </div>
      )}
    </main>
  );
}
