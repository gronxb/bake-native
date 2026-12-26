/**
 * What a scroller with `onRefresh` owes, from the list of what happened to it. No states: every answer looks back at
 * the touches and the writes. The driver runs the same list on `refresh-pull.js`.
 */
import * as pull from '../src/refresh-pull.js';

export type Step =
  | ['touch', number]
  | ['move', number, number]
  | ['up']
  | ['cancel']
  | ['far']
  | ['refreshing', boolean]
  | ['onRefresh', boolean]
  | ['removed'];
export type Plan = { onRefresh: boolean; refreshing: boolean; steps: Step[] };
export type Seen = { shows: number | 'waits' | 'loads'; sends: number };

/** The finger's way that is far enough: the spinner goes half as far, and 64 px of it are enough. */
const farForFinger = 128;

/** The step at which the finger that is down after step `at` went down, or -1. */
export function fingerSince(steps: Step[], at: number) {
  const since = steps
    .slice(0, at + 1)
    .map(([what]) => what)
    .lastIndexOf('touch');
  return steps.slice(since + 1, at + 1).some(([what]) => what === 'up' || what === 'cancel') ? -1 : since;
}

/** The first way the finger moved in the touch that began at step `since`. */
const firstMove = (steps: Step[], since: number, at: number) =>
  steps.slice(since, at + 1).find((s) => s[0] === 'move' && (s[1] !== 0 || s[2] !== 0)) as [string, number, number];

export function expected({ onRefresh, refreshing, steps }: Plan): Seen[] {
  const events: number[] = [];
  const prop = (name: 'refreshing' | 'onRefresh', start: boolean, at: number) =>
    (steps
      .slice(0, at + 1)
      .filter(([what]) => what === name)
      .at(-1)?.[1] as boolean | undefined) ?? start;
  const loads = (at: number) => prop('refreshing', refreshing, at);
  const gone = (at: number) => steps.slice(0, at + 1).some(([what]) => what === 'removed');
  // Every write of `refreshing` answers the event before it.
  const waits = (at: number) =>
    events.some((sent) => !steps.slice(sent + 1, at + 1).some(([what]) => what === 'refreshing'));
  /** How far the finger is down in the pull that began at `since`, or null when the touch is no pull (any more). */
  const pulled = (since: number, at: number) => {
    const touch = steps[since];
    if (since < 0 || touch[0] !== 'touch' || touch[1] > 0 || waits(since)) return null;
    if (events.some((sent) => sent > since)) return null;
    const first = firstMove(steps, since, at);
    if (!first || first[2] <= Math.abs(first[1])) return null;
    for (let i = since; i <= at; i++) if (!prop('onRefresh', onRefresh, i) || loads(i)) return null;
    const last = steps
      .slice(since, at + 1)
      .filter(([what]) => what === 'move')
      .at(-1) as [string, number, number];
    return Math.max(0, last[2]);
  };
  return steps.map(([what], at) => {
    if (gone(at)) return { shows: 0, sends: 0 };
    const way = what === 'up' || what === 'far' ? pulled(fingerSince(steps, at - 1), at) : null;
    const sends = Number(way !== null && way >= farForFinger);
    if (sends) events.push(at);
    const shows = loads(at) ? 'loads' : waits(at) ? 'waits' : (pulled(fingerSince(steps, at), at) ?? 0) / 2;
    return { shows, sends };
  });
}

/** Runs the list on the code. `onStep` sees the scroller before each step. */
export function run({ onRefresh, refreshing, steps }: Plan, onStep?: (state: object, at: number) => void): Seen[] {
  let state: any = pull.createRefresh(onRefresh, refreshing);
  return steps.map((step, at) => {
    let sends = 0;
    if (state) {
      onStep?.(state, at);
      if (step[0] === 'touch') pull.touch(state, step[1]);
      else if (step[0] === 'move') pull.move(state, step[1], step[2]);
      else if (step[0] === 'up') sends = Number(pull.release(state));
      else if (step[0] === 'cancel') pull.cancel(state);
      else if (step[0] === 'refreshing') pull.setRefreshing(state, step[1]);
      else if (step[0] === 'onRefresh') pull.setOnRefresh(state, step[1]);
      else if (step[0] === 'removed') state = null;
      else throw new Error('only a system host sends ' + step[0]);
    }
    return { shows: state ? pull.shows(state) : 0, sends };
  });
}
