// Each product drawing shares the same stroke weight at every size.
export function Art(props) @{
  @switch (props.art) {
    @case 'mug': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M16 22h26v22a8 8 0 0 1-8 8H24a8 8 0 0 1-8-8z" />
        <path d="M42 28h4a6 6 0 0 1 0 12h-4" />
        <path d="M25 10c-2 3 2 5 0 8" />
        <path d="M33 10c-2 3 2 5 0 8" />
      </svg>
    }
    @case 'lamp': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M22 12h20l6 16H16z" />
        <path d="M32 28v20" />
        <path d="M22 52h20" />
      </svg>
    }
    @case 'chair': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <rect x="20" y="10" width="24" height="18" rx="3" />
        <path d="M16 32h32" />
        <path d="M20 32v22" />
        <path d="M44 32v22" />
      </svg>
    }
    @case 'plant': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M20 40h24l-3 16H23z" />
        <path d="M32 40V22" />
        <path d="M32 32c-8 0-12-6-12-12 8 0 12 6 12 12z" />
        <path d="M32 27c8 0 12-6 12-12-8 0-12 6-12 12z" />
      </svg>
    }
    @case 'candle': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M18 28h28v24a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4z" />
        <path d="M32 28v-6" />
        <path d="M32 22c-3-3-3-7 0-10 3 3 3 7 0 10z" />
      </svg>
    }
    @case 'tote': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M14 24h36l-3 30H17z" />
        <path d="M24 24v-6a8 8 0 0 1 16 0v6" />
      </svg>
    }
    @case 'sneaker': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M8 42c0-6 2-14 6-16l8 6 10-2 10 6 12 3c3 1 4 3 4 6v3H8z" />
        <path d="M8 46h48" />
        <path d="M24 33l4-3" />
        <path d="M30 32l4-3" />
      </svg>
    }
    @case 'glasses': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <circle cx="20" cy="34" r="9" />
        <circle cx="44" cy="34" r="9" />
        <path d="M29 34c2-3 4-3 6 0" />
        <path d="M11 34l-3-8" />
        <path d="M53 34l3-8" />
      </svg>
    }
    @case 'headphones': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M14 40v-8a18 18 0 0 1 36 0v8" />
        <rect x="10" y="38" width="10" height="16" rx="4" />
        <rect x="44" y="38" width="10" height="16" rx="4" />
      </svg>
    }
    @case 'watch': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <rect x="20" y="20" width="24" height="24" rx="6" />
        <path d="M24 20l2-10h12l2 10" />
        <path d="M24 44l2 10h12l2-10" />
        <path d="M32 26v6l4 3" />
      </svg>
    }
    @case 'backpack': {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M18 22a10 10 0 0 1 10-10h8a10 10 0 0 1 10 10v32H18z" />
        <path d="M24 38h16v10H24z" />
        <path d="M28 12V8h8v4" />
      </svg>
    }
    @default: {
      <svg class="art" width={props.size ?? 64} height={props.size ?? 64} viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width={(1.75 * 64 / (props.size ?? 64)).toFixed(2)} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" >
        <path d="M26 8h12v6l4 6v34a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4V20l4-6z" />
        <path d="M22 30h20" />
      </svg>
    }
  }
}
