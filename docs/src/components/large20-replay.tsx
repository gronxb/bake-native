'use client';

import { Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Lane = {
  id: string;
  label: string;
  frame: number;
  interaction?: number;
  color: string;
};

export function LaunchReplay({ device, lanes }: { device: string; lanes: Lane[] }) {
  const hasTap = lanes.some((lane) => lane.interaction != null);
  const end = Math.max(...lanes.map((lane) => lane.interaction ?? lane.frame));
  const slowdown = end < 250 ? 30 : 10;
  const [time, setTime] = useState(end);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const position = useRef(end);

  function seek(ms: number) {
    position.current = ms;
    setTime(ms);
  }

  function inspect(ms: number) {
    setPlaying(false);
    seek(ms);
  }

  useEffect(() => {
    if (!root.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || entry.intersectionRatio < 0.5) return;
        observer.disconnect();
        seek(0);
        setPlaying(true);
      },
      { threshold: 0.5 },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - position.current * slowdown;
    let raf: number;
    function tick(now: number) {
      const next = Math.min(end, Math.max(0, (now - start) / slowdown));
      seek(next);
      if (next < end) raf = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, end, slowdown]);

  const Icon = playing ? Pause : time === end ? RotateCcw : Play;
  return (
    <div ref={root} className="mt-4 rounded-xl border border-slate-700 bg-slate-950 p-3 text-slate-100 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-300">
          <strong className="font-mono text-xl text-white">{time.toFixed(2)}</strong> ms from launch
        </span>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold hover:bg-slate-700"
          onClick={() => {
            if (time === end) seek(0);
            setPlaying(!playing);
          }}
        >
          <Icon size={14} aria-hidden />
          {playing ? 'Pause' : time === end ? 'Replay' : 'Play'} · {slowdown}× slower
        </button>
      </div>
      <input
        type="range"
        min={0}
        max={end}
        step="any"
        value={time}
        aria-label={`${device} ${hasTap ? 'Large20' : 'Norrow'} time from launch in milliseconds`}
        className="my-3 block w-full cursor-pointer accent-sky-400"
        onChange={(e) => inspect(e.currentTarget.valueAsNumber)}
      />
      {hasTap && (
        <div className="mb-5 grid grid-cols-4 gap-1.5 sm:gap-3" aria-hidden>
          {lanes.map(({ id, label, color, frame, interaction = frame }) => (
            <div key={id} className="min-w-0 text-center">
              <div className="mb-2 truncate text-[10px] font-semibold sm:text-xs" style={{ color }}>
                {label.split(' ')[0]}
              </div>
              <div className="relative mx-auto flex h-28 max-w-32 flex-col justify-center overflow-hidden rounded-lg border border-slate-700 bg-slate-900 sm:h-36">
                {time < frame ? (
                  <span className="text-xs text-slate-400">···</span>
                ) : (
                  <div className="flex h-full flex-col justify-evenly bg-slate-50 px-1.5 sm:px-3">
                    <span className="text-[10px] font-bold text-slate-900 sm:text-sm">
                      Count: {time >= interaction ? 1 : 0}
                    </span>
                    <div
                      className={`relative rounded py-1 text-[8px] font-semibold sm:text-xs ${time < interaction ? 'bg-amber-300 text-slate-950' : 'bg-slate-900 text-white'}`}
                    >
                      Increment
                      {time < interaction && (
                        <span className="absolute -right-1 top-1/2 size-3 rounded-full border-2 border-white bg-sky-500 shadow" />
                      )}
                    </div>
                    <div className="grid gap-1">
                      {Array.from({ length: 6 }, (_, i) => (
                        <div key={i} className="h-1 rounded-sm bg-slate-200 sm:h-1.5" />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="relative space-y-4">
        {lanes.map(({ id, label, frame, interaction, color }) => {
          const visible = time >= frame;
          const done = time >= (interaction ?? frame);
          return (
            <div key={id}>
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="flex items-center gap-2 font-semibold">
                  <span className="size-2 rounded-full" style={{ background: color }} />
                  {label}
                </span>
                <span
                  className={`rounded px-2 py-1 font-mono ${done ? 'bg-emerald-400/15 text-emerald-300' : visible ? 'bg-amber-400/15 text-amber-300' : 'bg-slate-800 text-slate-300'}`}
                >
                  {done ? (hasTap ? 'Count: 1' : 'Visible') : visible ? 'Tap · Count: 0' : 'Launching'}
                </span>
              </div>
              <div className="relative my-2 h-3 rounded bg-slate-800" aria-hidden>
                <div
                  className="absolute h-full rounded-l"
                  style={{ background: color, width: `${(100 * Math.min(time, frame)) / end}%` }}
                />
                {interaction != null && (
                  <div
                    className="absolute h-full bg-amber-300"
                    style={{
                      left: `${(100 * frame) / end}%`,
                      width: `${(100 * Math.max(0, Math.min(time, interaction) - frame)) / end}%`,
                    }}
                  />
                )}
                <span className="absolute -top-1 h-5 w-px bg-white/70" style={{ left: `${(100 * frame) / end}%` }} />
                <span
                  className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${done ? 'border-emerald-200 bg-emerald-400' : 'border-slate-500 bg-slate-900'}`}
                  style={{ left: `${(100 * (interaction ?? frame)) / end}%` }}
                />
              </div>
              <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-[11px] tabular-nums text-slate-300">
                <button
                  type="button"
                  className="underline decoration-slate-600 underline-offset-2"
                  onClick={() => inspect(frame)}
                >
                  First Frame {frame.toFixed(2)} ms
                </button>
                {interaction != null && (
                  <button
                    type="button"
                    className="text-emerald-300 underline decoration-emerald-700 underline-offset-2"
                    onClick={() => inspect(interaction)}
                  >
                    Time to First Interaction {interaction.toFixed(2)} ms
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-4 border-t border-slate-800 pt-3 text-xs leading-relaxed text-slate-300">
        {hasTap
          ? 'The white tick marks the first frame and tap. Amber ends when the counter changes. These are separate medians, so the gap can differ from median tap latency.'
          : 'Each bar stops when the storefront first shows content. Shorter is faster.'}{' '}
        Drag the slider or select a time to pause all four builds.
      </p>
    </div>
  );
}
