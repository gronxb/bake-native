// How an embedded screen gets data from its native host (docs/content/docs/reference/api-host.mdx):
// the launch value travels once as `initialProps`, later values travel as named events. The
// labels are the page's own example: status "Packing" at launch, "Shipped" on `orderStatus`.

import { MotionFigure } from './motion-figure';

// One 9 s loop. The launch value crosses at 6–16%, "Read launch status" is pressed at 26% and the
// heading reads Packing from 30%; the native button is pressed at 48%, the event crosses at
// 52–62% and the heading reads Shipped from 66%.
//
// A narrow figure stacks the two sides, so a value travels down its track (`-down` keyframes) and
// every code label keeps its full text. From 32rem of figure width (Tailwind's `@lg`) the sides sit
// side by side and it travels across.
const CSS = `
@keyframes hem-chip-launch-down { 0%, 6% { top: 0; opacity: 0 } 8% { opacity: 1 } 16% { top: 100%; opacity: 1 } 18%, 100% { top: 100%; opacity: 0 } }
@keyframes hem-chip-event-down { 0%, 52% { top: 0; opacity: 0 } 54% { opacity: 1 } 62% { top: 100%; opacity: 1 } 64%, 100% { top: 100%; opacity: 0 } }
@keyframes hem-chip-launch-across { 0%, 6% { left: 0; opacity: 0 } 8% { opacity: 1 } 16% { left: 100%; opacity: 1 } 18%, 100% { left: 100%; opacity: 0 } }
@keyframes hem-chip-event-across { 0%, 52% { left: 0; opacity: 0 } 54% { opacity: 1 } 62% { left: 100%; opacity: 1 } 64%, 100% { left: 100%; opacity: 0 } }
@keyframes hem-waiting { 0%, 29% { opacity: 1 } 31%, 100% { opacity: 0 } }
@keyframes hem-packing { 0%, 29% { opacity: 0 } 31%, 65% { opacity: 1 } 67%, 100% { opacity: 0 } }
@keyframes hem-shipped { 0%, 65% { opacity: 0 } 67%, 100% { opacity: 1 } }
@keyframes hem-tap-read { 0%, 23% { opacity: 0; transform: scale(0.4) } 26% { opacity: 0.9; transform: scale(1) } 31%, 100% { opacity: 0; transform: scale(1.8) } }
@keyframes hem-tap-send { 0%, 45% { opacity: 0; transform: scale(0.4) } 48% { opacity: 0.9; transform: scale(1) } 53%, 100% { opacity: 0; transform: scale(1.8) } }
@keyframes hem-lit-initial { 0%, 4% { opacity: 0.45 } 6%, 16% { opacity: 1 } 20%, 100% { opacity: 0.45 } }
@keyframes hem-lit-props { 0%, 23% { opacity: 0.45 } 26%, 36% { opacity: 1 } 40%, 100% { opacity: 0.45 } }
@keyframes hem-lit-send { 0%, 46% { opacity: 0.45 } 48%, 62% { opacity: 1 } 66%, 100% { opacity: 0.45 } }
@keyframes hem-lit-on { 0%, 62% { opacity: 0.45 } 64%, 78% { opacity: 1 } 84%, 100% { opacity: 0.45 } }
.hem-anim { animation-duration: 9s; animation-iteration-count: infinite; animation-timing-function: linear; }
.hem-channel { position: relative; height: 44px; }
.hem-track { position: absolute; top: 0; bottom: 0; border-left: 1px dashed currentColor; }
.hem-chip { position: absolute; top: 0; translate: -50% -50%; opacity: 0; }
.hem-track-launch, .hem-chip-launch { left: 25%; }
.hem-track-event, .hem-chip-event { left: 75%; }
.hem-chip-launch { animation-name: hem-chip-launch-down; }
.hem-chip-event { animation-name: hem-chip-event-down; }
@container (min-width: 32rem) {
  .hem-channel { height: auto; }
  .hem-track { top: auto; bottom: auto; left: 0; right: 0; border-left: 0; border-top: 1px dashed currentColor; }
  .hem-chip { left: 0; }
  .hem-track-launch, .hem-chip-launch { top: 43px; }
  .hem-track-event { bottom: 20px; }
  .hem-chip-event { top: auto; bottom: 20px; translate: -50% 50%; }
  .hem-chip-launch { animation-name: hem-chip-launch-across; }
  .hem-chip-event { animation-name: hem-chip-event-across; }
}
.hem-waiting { animation-name: hem-waiting; }
.hem-packing { animation-name: hem-packing; }
.hem-shipped { animation-name: hem-shipped; }
.hem-tap-read { animation-name: hem-tap-read; }
.hem-tap-send { animation-name: hem-tap-send; }
.hem-lit-initial { animation-name: hem-lit-initial; }
.hem-lit-props { animation-name: hem-lit-props; }
.hem-lit-send { animation-name: hem-lit-send; }
.hem-lit-on { animation-name: hem-lit-on; }
@media (prefers-reduced-motion: reduce) {
  .hem-anim { animation: none !important; }
  .hem-chip-launch, .hem-chip-event, .hem-tap-read, .hem-tap-send, .hem-waiting, .hem-packing { opacity: 0; }
  .hem-shipped, .hem-lit-initial, .hem-lit-props, .hem-lit-send, .hem-lit-on { opacity: 1; }
}
`;

const SIDE = 'flex min-w-0 flex-col rounded-lg border border-fd-border bg-fd-background p-2.5';
const SIDE_LABEL =
  'mb-2 whitespace-nowrap text-[10px] font-semibold uppercase leading-[15px] tracking-wide text-fd-muted-foreground';
const CODE = 'hem-anim block truncate rounded px-1.5 py-1 font-mono text-[10px] leading-tight';
const BUTTON =
  'relative flex h-7 items-center justify-center whitespace-nowrap rounded-md px-2 text-[10px] font-semibold';
const TAP = 'hem-anim pointer-events-none absolute -top-1 right-1 h-6 w-6 rounded-full bg-sky-400/70 opacity-0';
const CHIP = 'hem-anim hem-chip whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold';

export function HostEventsMotion() {
  return (
    <MotionFigure
      title="How the host’s data reaches your screen"
      hint="Launch value once, events later"
      steps={[
        <>
          The host sets <code>initialProps</code> before it loads the bundle.
        </>,
        <>
          Your code reads <code>host.props.status</code> after mounting: <strong>Packing</strong>.
        </>,
        <>
          The host calls <code>sendEvent</code>, and <code>host.on</code> receives <strong>Shipped</strong>.
        </>,
      ]}
    >
      <style>{CSS}</style>
      <div className="grid grid-cols-1 items-stretch gap-2 @lg:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)]">
        <div className={SIDE}>
          <div className={SIDE_LABEL}>Native app</div>
          <code className={`${CODE} hem-lit-initial bg-emerald-500/15 text-emerald-700 dark:text-emerald-300`}>
            initialProps
          </code>
          <div className={`${BUTTON} my-2 bg-fd-primary text-fd-primary-foreground`}>
            Native button
            <span className={`${TAP} hem-tap-send`} />
          </div>
          <code className={`${CODE} hem-lit-send mt-auto bg-sky-500/15 text-sky-700 dark:text-sky-300`}>
            sendEvent("orderStatus")
          </code>
        </div>

        <div className="hem-channel text-fd-border" aria-hidden="true">
          <div className="hem-track hem-track-launch" />
          <span className={`${CHIP} hem-chip-launch bg-emerald-500/20 text-emerald-700 dark:text-emerald-300`}>
            Packing
          </span>
          <div className="hem-track hem-track-event" />
          <span className={`${CHIP} hem-chip-event bg-sky-500/20 text-sky-700 dark:text-sky-300`}>Shipped</span>
        </div>

        <div className={SIDE}>
          <div className={SIDE_LABEL}>Embedded screen</div>
          <code className={`${CODE} hem-lit-props bg-emerald-500/15 text-emerald-700 dark:text-emerald-300`}>
            host.props.status
          </code>
          <div className="relative mt-2 h-6 text-base font-bold text-fd-foreground">
            <span className="hem-anim hem-waiting absolute inset-0">Waiting</span>
            <span className="hem-anim hem-packing absolute inset-0 opacity-0">Packing</span>
            <span className="hem-anim hem-shipped absolute inset-0 opacity-0">Shipped</span>
          </div>
          <div className={`${BUTTON} my-2 border border-fd-border bg-fd-secondary text-fd-foreground`}>
            Read launch status
            <span className={`${TAP} hem-tap-read`} />
          </div>
          <code className={`${CODE} hem-lit-on mt-auto bg-sky-500/15 text-sky-700 dark:text-sky-300`}>
            host.on('orderStatus')
          </code>
        </div>
      </div>
    </MotionFigure>
  );
}
