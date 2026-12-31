import { MotionFigure } from './motion-figure';

const CSS = `
@keyframes tb-move {
  0%, 12% { transform: translateX(0) }
  34%, 100% { transform: translateX(16px) }
}
@keyframes tb-pointer {
  0%, 38% { left: 50% }
  56%, 100% { left: 32px }
}
@keyframes tb-press {
  0%, 57%, 72%, 100% { transform: scale(1) }
  62%, 67% { transform: scale(.9) }
}
@keyframes tb-current { 0%, 67% { opacity: 1 } 68%, 100% { opacity: 0 } }
@keyframes tb-all { 0%, 67% { opacity: 0 } 68%, 100% { opacity: 1 } }
.tb-demo { transform: translateX(16px); animation: tb-move 6s ease-in-out infinite }
.tb-pointer { left: 32px; animation: tb-pointer 6s ease-in-out infinite }
.tb-press { animation: tb-press 6s ease-in-out infinite }
.tb-current { opacity: 0; animation: tb-current 6s infinite }
.tb-all { animation: tb-all 6s infinite }
@media (prefers-reduced-motion: reduce) {
  .tb-demo, .tb-demo * { animation: none !important }
}
`;

export function TitleBarMotion() {
  return (
    <MotionFigure
      title="Where the desktop host sends a press"
      hint="React and Octane on macOS and Windows"
      steps={[
        'Drag Chat. The host moves the window with the pointer.',
        'Press Threads. The host sends the press to the button and keeps the window still.',
        'The app switches from Current thread to All threads.',
      ]}
    >
      <style>{CSS}</style>
      <div aria-hidden="true" className="rounded-lg border border-dashed border-fd-border py-3 pr-7 pl-3">
        <div className="tb-demo rounded-md border border-fd-border bg-fd-background text-center text-xs">
          <div className="relative grid h-[34px] grid-cols-[64px_1fr_64px] items-center rounded-t-md bg-sky-500/15 font-semibold text-sky-800 dark:text-sky-200">
            <span className="tb-press mx-1 rounded bg-emerald-700 py-1 text-white">Threads</span>
            <span>Chat</span>
            <span>Ready</span>
            <span className="tb-pointer absolute top-[25px] size-3 -translate-x-1/2 rounded-full bg-amber-500 ring-2 ring-fd-background" />
          </div>
          <div className="grid py-4 text-fd-foreground">
            <span className="tb-current col-start-1 row-start-1">Current thread</span>
            <span className="tb-all col-start-1 row-start-1">All threads</span>
          </div>
        </div>
      </div>
    </MotionFigure>
  );
}
