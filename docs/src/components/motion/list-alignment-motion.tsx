import { MotionFigure } from './motion-figure';

const css = `
@media (prefers-reduced-motion: no-preference) {
  @keyframes list-gap {
    0%, 45% { background-color: transparent }
    55%, 100% { background-color: rgb(245 158 11 / 15%) }
  }
  .list-gap { animation: list-gap 6s ease-in-out infinite }
  .list-gap-below { animation-direction: reverse }
}
`;

function Messages({ aligned }: { aligned: boolean }) {
  return (
    <div>
      <div className="mb-2 text-center font-mono text-xs">alignToEnd={String(aligned)}</div>
      <div className="flex flex-col overflow-hidden rounded-lg border border-fd-border text-sm tabular-nums">
        <div
          className={`list-gap grid h-[200px] place-items-center text-xs text-fd-muted-foreground ${aligned ? 'bg-amber-500/15' : 'list-gap-below order-last'}`}
        >
          200 px {aligned ? 'above' : 'below'}
        </div>
        {[0, 1].map((index) => (
          <div
            key={index}
            className={`flex h-[50px] items-center justify-between px-3 font-medium ${index === 0 ? 'bg-sky-500/15 text-sky-800 dark:text-sky-200' : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'}`}
          >
            <span>Row {index + 1}</span>
            <span>{(aligned ? 200 : 0) + index * 50} px</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListAlignmentMotion() {
  return (
    <MotionFigure
      title="Two messages in a 300 px list"
      hint="Row starts measured from the top"
      steps={[
        'By default, the rows start at 0 and 50 px.',
        'Two 50 px rows leave 200 px free.',
        'With alignToEnd, the same rows start at 200 and 250 px.',
      ]}
    >
      <style>{css}</style>
      <div className="grid gap-4 @lg:grid-cols-2">
        <Messages aligned={false} />
        <Messages aligned />
      </div>
    </MotionFigure>
  );
}
