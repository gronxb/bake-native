export function ArenaSurface({ attach }: { attach: (element: unknown) => void }) {
  if (typeof HTMLCanvasElement === 'undefined') return null;
  return <canvas className="arena" ref={attach} width={360} height={640} data-testid="arena" aria-label="Arena" />;
}
