// What `viewportFit` changes (docs/content/docs/reference/api-safe-area-view.mdx), drawn for iOS: where the page's
// box begins, and the padding that keeps the text in place. Reduced motion holds the final state of `'cover'`.

import type { ReactNode } from 'react';
import { MotionFigure } from './motion-figure';

// One 7 s loop: the page of `'cover'` starts like `'auto'`, grows to the top edge by 45%, and holds. The text stays.
const CSS = `
@keyframes vfm-box { 0%, 25% { top: 32px } 45%, 96% { top: 0 } 100% { top: 32px } }
@keyframes vfm-pad { 0%, 25% { height: 0 } 45%, 96% { height: 32px } 100% { height: 0 } }
@keyframes vfm-note { 0%, 40% { opacity: 0 } 50%, 94% { opacity: 1 } 100% { opacity: 0 } }
.vfm-anim { animation-duration: 7s; animation-iteration-count: infinite; animation-timing-function: ease-in-out; }
.vfm-box { top: 0; animation-name: vfm-box; }
.vfm-pad { height: 32px; animation-name: vfm-pad; }
.vfm-note { animation-name: vfm-note; }
@media (prefers-reduced-motion: reduce) { .vfm-anim { animation: none !important; } }
`;

function Screen({ value, note, children }: { value: string; note: ReactNode; children: ReactNode }) {
  return (
    <div className="flex w-32 flex-col items-center gap-2">
      <code className="text-xs font-semibold text-fd-foreground">{value}</code>
      <div className="relative h-52 w-32 overflow-hidden rounded-lg border-2 border-fd-border bg-fd-background">
        {children}
        <span className="absolute inset-x-0 top-0 flex h-8 items-center justify-center border-b border-dashed border-amber-500/70 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          status bar
        </span>
      </div>
      <span className="h-4 text-center text-[11px] leading-tight text-fd-muted-foreground">{note}</span>
    </div>
  );
}

export function ViewportFitMotion() {
  return (
    <MotionFigure
      title={
        <>
          The same page with <code>&apos;auto&apos;</code> and <code>&apos;cover&apos;</code>
        </>
      }
      hint="Drawing of an iPhone screen"
      steps={[
        <>
          With <code>&apos;auto&apos;</code> the blue page starts below the status bar.
        </>,
        <>
          With <code>&apos;cover&apos;</code> it starts at the top edge of the screen.
        </>,
        <>
          <code>SafeAreaView</code> adds the height of the status bar as padding, so the text stays where it was.
        </>,
      ]}
    >
      <style>{CSS}</style>
      <div className="flex flex-wrap justify-center gap-4 @lg:gap-x-12 rounded-lg border border-dashed border-fd-border bg-fd-background p-4">
        <Screen value="'auto'" note="No top padding">
          <div className="absolute inset-x-0 bottom-0 top-8 bg-sky-500/25">
            <span className="block px-2 text-sm text-fd-foreground">Today</span>
          </div>
        </Screen>
        <Screen value="'cover'" note={<span className="vfm-anim vfm-note">Top padding</span>}>
          <div className="vfm-anim vfm-box absolute inset-x-0 bottom-0 bg-sky-500/25">
            <div className="vfm-anim vfm-pad" />
            <span className="block px-2 text-sm text-fd-foreground">Today</span>
          </div>
        </Screen>
      </div>
    </MotionFigure>
  );
}
