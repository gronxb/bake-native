// The React version of ../src/Icons.tsrx, Norrow's one icon set: 24 px grid, 1.75 px round strokes,
// no fills, drawn in currentColor, so an icon takes the color of the text around it.

type IconProps = { className?: string; size?: number };

export const IconSearch = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </svg>
);

export const IconHome = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 11l8-6.5 8 6.5" />
    <path d="M6 9.5V19h12V9.5" />
    <path d="M10 19v-5h4v5" />
  </svg>
);

export const IconBag = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 8h14l-1 12H6z" />
    <path d="M9 8V7a3 3 0 0 1 6 0v1" />
  </svg>
);

export const IconAlert = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5" />
    <path d="M12 16.2v.1" />
  </svg>
);

export const IconCheck = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

export const IconChevron = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M10 6.5l5.5 5.5-5.5 5.5" />
  </svg>
);

export const IconClose = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6.5 6.5l11 11" />
    <path d="M17.5 6.5l-11 11" />
  </svg>
);

export const IconTruck = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 6.5h11v10H3z" />
    <path d="M14 10h4l3 3v3.5h-7" />
    <circle cx="7" cy="18" r="1.8" />
    <circle cx="17.5" cy="18" r="1.8" />
  </svg>
);

export const IconMinus = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 12h12" />
  </svg>
);

export const IconPlus = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 6v12" />
    <path d="M6 12h12" />
  </svg>
);

export const IconGift = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="4" y="9" width="16" height="11" rx="1.5" />
    <path d="M3.5 9h17" />
    <path d="M12 9v11" />
    <path d="M12 9c-1.5-3-5-3.5-5-1.5S10 9 12 9c2 0 5-0.5 5-1.5S13.5 6 12 9z" />
  </svg>
);

export const IconSignal = (props: IconProps) => (
  <svg
    className={props.className ?? 'icon'}
    width={props.size ?? 20}
    height={props.size ?? 20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 18.5v.1" />
    <path d="M8.5 15a5 5 0 0 1 7 0" />
    <path d="M5.5 12a9 9 0 0 1 13 0" />
    <path d="M4 4l16 16" />
  </svg>
);
