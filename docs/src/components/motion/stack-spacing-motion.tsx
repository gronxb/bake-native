// What `spacing` and `Spacer` each control (docs/content/docs/reference/ui-column.mdx and ui-spacer.mdx), drawn at
// with the page's own delivery summary. The gaps are real size: the Column's follow `gap` (12, then
// 24) while the Row's `Spacer size={16}` keeps its width. Reduced motion holds the 24 state.

import { MotionFigure } from './motion-figure';

// One 6 s loop: the gaps are 12 px until 40%, grow to 24 px by 50%, hold, and return by 100%.
const CSS = `
@keyframes ssm-gap { 0%, 40% { height: 12px } 50%, 90% { height: 24px } 100% { height: 12px } }
@keyframes ssm-twelve { 0%, 42% { opacity: 1 } 48%, 92% { opacity: 0 } 98%, 100% { opacity: 1 } }
@keyframes ssm-twenty-four { 0%, 42% { opacity: 0 } 48%, 92% { opacity: 1 } 98%, 100% { opacity: 0 } }
.ssm-anim { animation-duration: 6s; animation-iteration-count: infinite; animation-timing-function: ease-in-out; }
.ssm-gap { animation-name: ssm-gap; }
.ssm-twelve { animation-name: ssm-twelve; }
.ssm-twenty-four { animation-name: ssm-twenty-four; }
@media (prefers-reduced-motion: reduce) {
  .ssm-anim { animation: none !important; }
  .ssm-gap { height: 24px; }
  .ssm-twelve { opacity: 0; }
  .ssm-twenty-four { opacity: 1; }
}
`;

function Gap() {
  return (
    <div className="ssm-anim ssm-gap relative h-3 w-full rounded-sm bg-amber-500/25 outline-1 outline-dashed outline-amber-500/60">
      <span className="absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
        <span className="ssm-anim ssm-twelve">spacing 12</span>
        <span className="ssm-anim ssm-twenty-four absolute left-0 opacity-0">spacing 24</span>
      </span>
    </div>
  );
}

export function StackSpacingMotion() {
  return (
    <MotionFigure
      title={
        <>
          <code>spacing</code> and <code>Spacer</code> in the delivery summary
        </>
      }
      hint="Gaps drawn at real size"
      steps={[
        <>
          <code>Column</code> stacks its three children and puts <code>spacing</code> between them.
        </>,
        <>
          Change <code>gap</code> from 12 to 24 and both vertical gaps double.
        </>,
        <>
          <code>Spacer size=&#123;16&#125;</code> is a child of the <code>Row</code>, so it stays 16 wide.
        </>,
      ]}
    >
      <style>{CSS}</style>
      {/* Nothing wraps: a wrapped line would change the heights the figure is drawn to show. */}
      <div className="overflow-x-auto rounded-lg border border-dashed border-fd-border bg-fd-background p-3 sm:p-5">
        <div className="inline-flex flex-col items-start whitespace-nowrap pr-24 text-fd-foreground">
          <span className="text-xl font-bold leading-7">Delivery</span>
          <Gap />
          <span className="relative flex items-center text-base leading-6">
            Today
            <span className="inline-block h-6 w-4 rounded-sm bg-sky-500/25 outline-1 outline-dashed outline-sky-500/60" />
            2–4 PM
            <span className="absolute left-full ml-2 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
              Spacer 16
            </span>
          </span>
          <Gap />
          <span className="text-base leading-6">Leave at the front desk</span>
        </div>
      </div>
    </MotionFigure>
  );
}
