export type Sample = { x: number; t: number };

export function recordMove(samples: Sample[], e: PointerEvent) {
  for (const point of e.getCoalescedEvents?.() ?? [e]) {
    samples.push({ x: point.clientX, t: point.timeStamp });
  }
  // One delayed delivery can contain more than a full velocity window.
  while (samples.length && e.timeStamp - samples[0].t > 100) samples.shift();
}

/** Velocity (px/ms) of the samples in the last 100 ms. */
export function releaseVelocity(samples: Sample[]) {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const recent = samples.filter((s) => last.t - s.t <= 100);
  const first = recent[0];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}
