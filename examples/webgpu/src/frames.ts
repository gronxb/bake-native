import { active, advance, dodge, fire, type Player, type Shot } from './game';

export type Feedback = Shot | 'dash' | 'hurt' | 'lost';

/** `rate`: how fast the game's clock runs against the frames' (src/clock.ts). */
export function frames(p: Player, draw: (p: Player) => void, feedback: (event: Feedback) => void, rate = 1) {
  const keys = new Set<string>();
  const stick = { x: 0, y: 0 };
  let shooting = false;
  let frame: number | undefined;
  let last: number | undefined;
  const axes = () =>
    [
      stick.x + Number(keys.has('d')) - Number(keys.has('a')),
      stick.y + Number(keys.has('w')) - Number(keys.has('s')),
    ] as const;
  function wake() {
    frame ??= requestAnimationFrame(tick);
  }
  function tick(time: number) {
    frame = undefined;
    const dt = last === undefined ? 0 : ((time - last) / 1000) * rate;
    const running = active(p);
    if (running) {
      const shield = p.shield;
      advance(p, dt, ...axes());
      const shot = shooting ? fire(p) : undefined;
      // Keep one tactile cue per frame. A held trigger gives feedback only on contact or overheat.
      if (p.shield < shield) feedback(p.shield ? 'hurt' : 'lost');
      else if (shot && shot !== 'shot') feedback(shot);
    }
    draw(p);
    last = p.phase === 'playing' ? time : undefined;
    if (running && p.phase === 'playing') wake();
  }
  function release() {
    shooting = false;
    keys.clear();
    stick.x = stick.y = 0;
    last = undefined;
  }
  return {
    keys,
    stick,
    wake,
    release,
    trigger(down: boolean) {
      shooting = down;
      if (down) {
        const shot = fire(p);
        if (shot) feedback(shot);
        wake();
      }
    },
    dash() {
      if (dodge(p, ...axes())) feedback('dash');
      wake();
    },
    stop() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      release();
    },
  };
}
