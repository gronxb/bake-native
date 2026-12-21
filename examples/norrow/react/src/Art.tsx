// The React version of ../src/Art.tsrx: one line drawing per kind of product (1.75 px strokes at
// every size, currentColor) on a neutral tile.
const PATHS: Record<string, string> = {
  mug: 'M16 22h26v22a8 8 0 0 1-8 8H24a8 8 0 0 1-8-8z M42 28h4a6 6 0 0 1 0 12h-4 M25 10c-2 3 2 5 0 8 M33 10c-2 3 2 5 0 8',
  lamp: 'M22 12h20l6 16H16z M32 28v20 M22 52h20',
  chair: 'M16 32h32 M20 32v22 M44 32v22',
  plant: 'M20 40h24l-3 16H23z M32 40V22 M32 32c-8 0-12-6-12-12 8 0 12 6 12 12z M32 27c8 0 12-6 12-12-8 0-12 6-12 12z',
  candle: 'M18 28h28v24a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4z M32 28v-6 M32 22c-3-3-3-7 0-10 3 3 3 7 0 10z',
  tote: 'M14 24h36l-3 30H17z M24 24v-6a8 8 0 0 1 16 0v6',
  sneaker: 'M8 42c0-6 2-14 6-16l8 6 10-2 10 6 12 3c3 1 4 3 4 6v3H8z M8 46h48 M24 33l4-3 M30 32l4-3',
  glasses: 'M29 34c2-3 4-3 6 0 M11 34l-3-8 M53 34l3-8',
  headphones: 'M14 40v-8a18 18 0 0 1 36 0v8',
  watch: 'M24 20l2-10h12l2 10 M24 44l2 10h12l2-10 M32 26v6l4 3',
  backpack: 'M18 22a10 10 0 0 1 10-10h8a10 10 0 0 1 10 10v32H18z M24 38h16v10H24z M28 12V8h8v4',
};
const BOTTLE = 'M26 8h12v6l4 6v34a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4V20l4-6z M22 30h20';

export function Art({ art, size = 64 }: { art: string; size?: number }) {
  return (
    <svg
      className="art"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={((1.75 * 64) / size).toFixed(2)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {art === 'chair' && <rect x="20" y="10" width="24" height="18" rx="3" />}
      {art === 'glasses' && (
        <>
          <circle cx="20" cy="34" r="9" />
          <circle cx="44" cy="34" r="9" />
        </>
      )}
      {art === 'watch' && <rect x="20" y="20" width="24" height="24" rx="6" />}
      <path d={PATHS[art] ?? BOTTLE} />
      {art === 'headphones' && (
        <>
          <rect x="10" y="38" width="10" height="16" rx="4" />
          <rect x="44" y="38" width="10" height="16" rx="4" />
        </>
      )}
    </svg>
  );
}
