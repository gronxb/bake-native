import type { ReactNode } from 'react';

/**
 * The frame every motion graphic shares. A motion graphic explains how something works when a
 * recording cannot: pure CSS keyframes, rendered on the server, never drawn to look like a device
 * recording. Each one must stay readable with reduced motion, so `steps` spells out the same
 * sequence in words.
 *
 * The figure is a container: lay a graphic out by the figure's own width (`@lg:`, or
 * `@container (min-width: 32rem)` in its CSS), never the viewport's. Beside the docs sidebar a
 * 768-pixel screen leaves the figure about 420 pixels.
 */
export function MotionFigure({
  title,
  hint,
  steps,
  children,
}: {
  title: ReactNode;
  hint: string;
  steps: ReactNode[];
  children: ReactNode;
}) {
  return (
    <figure className="@container not-prose my-6 rounded-xl border border-fd-border bg-fd-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-fd-foreground">{title}</span>
        <span className="rounded-md bg-fd-secondary px-2 py-0.5 text-[11px] text-fd-muted-foreground">{hint}</span>
      </div>
      {children}
      <figcaption>
        <ol className="mt-3 grid gap-1.5 text-xs leading-snug text-fd-muted-foreground @xl:grid-cols-3">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-fd-secondary text-[10px] font-semibold text-fd-foreground">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  );
}
