// The rate the game's clock runs at: 1 is real time. A test can slow the whole game down, so a
// state it checks on a slow device (a dash recharging in 1.5 s, the drones' next shot) does not
// pass before the check reads the screen. Every timer runs at the same rate, so the rules stay
// the same: the drones fire, the dash recharges, the heat cools, only later. The rate comes from
// the root props on a native host (`clock`) and from the page's query on the web (`?clock=`).

/** A rate in (0, 1], or 1 for anything else: a test may slow the game, never speed it up. */
export function clockRate(value: unknown): number {
  const rate = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : 1;
}

/** The launch's rate: the `clock` prop, else (no prop, or an empty one) the `clock` query parameter of `search`. */
export function launchClock(prop: unknown, search = ''): number {
  if (prop !== undefined && prop !== '') return clockRate(prop);
  if (!search) return 1;
  return clockRate(new URLSearchParams(search).get('clock') ?? undefined);
}
