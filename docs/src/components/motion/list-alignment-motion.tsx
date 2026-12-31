import { MotionFigure } from './motion-figure';

const CSS = `
@keyframes list-align-end {
  0%, 20% { transform: translateY(0); }
  45%, 100% { transform: translateY(200px); }
}
.list-align-end { animation: list-align-end 6s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .list-align-end { animation: none; transform: translateY(200px); }
}
`;

export function ListAlignmentMotion() {
  return (
    <MotionFigure
      title="Two messages in a 300 px list"
      hint="50 px per row"
      steps={[
        'By default, the rows start at 0 and 50 px from the top.',
        <>
          <code>alignToEnd</code> moves both rows down by 200 px. They start at 200 and 250 px.
        </>,
        'Once the messages fill the list, there is no gap above them.',
      ]}
    >
      <style>{CSS}</style>
      <div className="grid gap-4 @lg:grid-cols-2">
        {[false, true].map((aligned) => (
          <div key={String(aligned)}>
            <div className="mb-2 text-center font-mono text-xs font-semibold text-fd-foreground">
              {aligned ? 'alignToEnd' : 'Default'}
            </div>
            <div className="relative h-[300px] rounded-lg bg-fd-background ring-1 ring-fd-border">
              <div className={aligned ? 'list-align-end' : undefined}>
                <div className="flex h-[50px] items-center justify-center rounded-lg bg-sky-500/15 text-sm font-medium text-sky-800 dark:text-sky-200">
                  First message
                </div>
                <div className="flex h-[50px] items-center justify-center rounded-lg bg-emerald-500/15 text-sm font-medium text-emerald-800 dark:text-emerald-200">
                  Second message
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </MotionFigure>
  );
}
