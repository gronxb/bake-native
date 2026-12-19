import { Easing } from './animated-values.js';
export { AnimatedInterpolation, AnimatedValue, Easing } from './animated-values.js';
export { resolveAnimatedStyle } from './animated-style.js';

const defaults = {
  now: () => globalThis.performance?.now() ?? Date.now(),
  requestFrame: (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16)),
  cancelFrame: (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
};
let scheduler = defaults;

export function setAnimationScheduler(next = defaults) {
  scheduler = next;
}

// Each start owns its frame and children. Invalidate it before stopping children,
// since stop synchronously reports an interrupted animation to its parent.
function animation(begin, reset, value) {
  let active;
  function stop() {
    active?.finish(false);
  }
  return {
    start(callback) {
      const previous = value ? value._animation : active;
      let running = true;
      const run = {
        clock: scheduler,
        finish(finished) {
          if (!running) return;
          running = false;
          if (active === run) active = undefined;
          if (value?._animation === run) value._animation = null;
          run.cleanup?.(finished);
          callback?.({ finished });
        },
        get running() {
          return running;
        },
      };
      // Publish both owners before interrupting. The callback may immediately
      // replace this run, even by restarting the very same animation object.
      active = run;
      if (value) value._animation = run;
      previous?.finish(false);
      if (run.running) begin(run);
    },
    stop,
    reset() {
      stop();
      reset?.();
    },
  };
}

function frames(value, wait, createStep) {
  return animation(
    (run) => {
      const step = createStep(value?._base);
      const clock = run.clock;
      const start = clock.now() + wait;
      let id;
      run.cleanup = () => {
        if (id != null) clock.cancelFrame(id);
      };
      function tick() {
        if (!run.running) return;
        id = null;
        const elapsed = clock.now() - start;
        if (elapsed >= 0 && step(elapsed)) run.finish(true);
        if (run.running) id = clock.requestFrame(tick);
      }
      id = clock.requestFrame(tick);
    },
    () => value?.setValue(value._initial),
    value,
  );
}

export function timing(value, { toValue, delay = 0, duration = 500, easing = Easing.inOut(Easing.ease) }) {
  return frames(value, delay, (from) => (ms) => {
    const done = ms >= duration;
    value._update(done ? toValue : from + (toValue - from) * easing(ms / duration));
    return done;
  });
}

export function spring(
  value,
  {
    toValue,
    tension,
    friction,
    stiffness = tension == null ? 100 : (tension - 30) * 3.62 + 194,
    damping = friction == null ? 10 : (friction - 8) * 3 + 25,
    mass = 1,
    velocity = 0,
    restDisplacementThreshold = 0.001,
    restSpeedThreshold = 0.001,
  },
) {
  if (!(mass > 0 && stiffness > 0 && damping >= 0)) throw new RangeError('Invalid spring parameters');
  // Solve the damped oscillator from elapsed time so skipped frames don't change its path.
  const a = damping / (2 * mass);
  const w2 = stiffness / mass;
  const b = Math.sqrt(Math.abs(w2 - a * a));
  return frames(value, 0, (from) => {
    const x = from - toValue;
    return (ms) => {
      const t = ms / 1000;
      let c, s;
      if (a * a > w2) {
        const slow = Math.exp((-a + b) * t),
          fast = Math.exp((-a - b) * t);
        c = (slow + fast) / 2;
        s = (slow - fast) / (2 * b);
      } else {
        const envelope = Math.exp(-a * t);
        c = envelope * Math.cos(b * t);
        s = envelope * (b === 0 ? t : Math.sin(b * t) / b);
      }
      const displacement = x * c + (velocity + a * x) * s;
      const speed = velocity * c - (a * velocity + w2 * x) * s;
      const done = Math.abs(displacement) <= restDisplacementThreshold && Math.abs(speed) <= restSpeedThreshold;
      value._update(done ? toValue : toValue + displacement);
      return done;
    };
  });
}

export function decay(value, { velocity, deceleration = 0.997 }) {
  if (!(deceleration >= 0 && deceleration < 1)) throw new RangeError('Expected deceleration in [0, 1)');
  const rate = 1 - deceleration;
  return frames(value, 0, (from) => (ms) => {
    const factor = Math.exp(-rate * ms);
    value._update(from + (velocity * (1 - factor)) / rate);
    return Math.abs(velocity * factor) < 0.001;
  });
}

export function delay(time) {
  return frames(null, time, () => () => true);
}

export function sequence(animations) {
  return animation(
    (run) => {
      let index = 0;
      run.cleanup = () => animations[index]?.stop();
      function next() {
        if (!run.running) return;
        if (index === animations.length) return run.finish(true);
        animations[index].start(({ finished }) => {
          if (!finished) return run.finish(false);
          index++;
          next();
        });
      }
      next();
    },
    () => animations.forEach((child) => child.reset()),
  );
}

export function parallel(animations, { stopTogether = true } = {}) {
  return animation(
    (run) => {
      let remaining = animations.length;
      if (!remaining) return run.finish(true);
      let success = true;
      const running = new Set();
      run.cleanup = () => {
        for (const child of running) child.stop();
      };
      for (const child of animations) {
        if (!run.running) break;
        running.add(child);
        child.start(({ finished }) => {
          running.delete(child);
          if (!finished) success = false;
          if (--remaining === 0 || (!finished && stopTogether)) run.finish(success);
        });
      }
    },
    () => animations.forEach((child) => child.reset()),
  );
}

export function stagger(time, animations) {
  return parallel(animations.map((child, i) => (i ? sequence([delay(i * time), child]) : child)));
}

export function loop(child, { iterations = -1, resetBeforeIteration = true } = {}) {
  return animation(
    (run) => {
      let count = 0,
        frame;
      run.cleanup = () => {
        if (frame != null) run.clock.cancelFrame(frame);
        child.stop();
      };
      function next() {
        if (!run.running) return;
        if (count === iterations) return run.finish(true);
        if (resetBeforeIteration) child.reset();
        if (!run.running) return;
        count++;
        let synchronous = true;
        child.start(({ finished }) => {
          if (!run.running) return;
          if (!finished || count === iterations) return run.finish(finished);
          // Empty groups finish synchronously, even inside an infinite loop.
          if (synchronous) frame = run.clock.requestFrame(next);
          else next();
        });
        synchronous = false;
      }
      next();
    },
    () => child.reset(),
  );
}
