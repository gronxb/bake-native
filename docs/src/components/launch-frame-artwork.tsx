import type { ProductArtworkId } from './launch-frame-model';

export function ProductHeroSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-fd-muted/80"
    >
      <div className="lfd-shimmer absolute inset-0" />
      <svg
        viewBox="0 0 48 36"
        className="relative z-10 h-8 w-10 text-fd-muted-foreground/45"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="4" y="4" width="40" height="28" rx="4" />
        <circle cx="15" cy="14" r="3" />
        <path d="M4 26l10-9 8 7 6-5 16 11" />
      </svg>
      <span className="relative z-10 mt-1.5 rounded bg-fd-background/70 px-1.5 py-0.5 font-mono text-[9px] font-medium text-fd-muted-foreground">
        image skeleton
      </span>
    </div>
  );
}

export function ProductHeroArtwork({ artwork, label }: { artwork: ProductArtworkId; label: string }) {
  if (artwork === 'runner') {
    return (
      <svg
        viewBox="0 0 240 136"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label={label}
        className="h-full w-full"
      >
        <defs>
          <linearGradient id="lfd-bg-runner" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0284c7" />
            <stop offset="55%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#1e3a8a" />
          </linearGradient>
          <radialGradient id="lfd-glow-runner" cx="52%" cy="48%" r="55%">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#7dd3fc" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="240" height="136" fill="url(#lfd-bg-runner)" />
        <rect width="240" height="136" fill="url(#lfd-glow-runner)" />
        <ellipse cx="122" cy="108" rx="76" ry="9" fill="#0f172a" opacity="0.32" />
        {/* Running shoe silhouette */}
        <g transform="translate(34 28)">
          <path
            d="M16 54 C24 38, 42 26, 56 14 C62 24, 72 28, 86 24 C104 38, 128 46, 156 50 C166 52, 171 58, 170 65 L14 65 C11 61, 13 57, 16 54 Z"
            fill="#f8fafc"
          />
          {/* Accent quarter panel */}
          <path d="M46 49 C70 43, 98 37, 124 46 C100 50, 74 54, 42 56 Z" fill="#38bdf8" />
          <path d="M54 39 C74 34, 92 31, 108 37" fill="none" stroke="#0284c7" strokeWidth="3.5" strokeLinecap="round" />
          {/* Laces */}
          <g stroke="#94a3b8" strokeWidth="2.5" strokeLinecap="round">
            <line x1="76" y1="24" x2="84" y2="29" />
            <line x1="84" y1="29" x2="92" y2="34" />
            <line x1="92" y1="34" x2="100" y2="39" />
          </g>
          {/* Midsole & air cushion */}
          <path d="M10 64 L172 64 C174 71, 168 76, 154 76 L22 76 C12 76, 8 71, 10 64 Z" fill="#e2e8f0" />
          <rect x="28" y="67" width="36" height="5" rx="2.5" fill="#0ea5e9" />
          <path d="M16 76 L160 76" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" opacity="0.45" />
        </g>
      </svg>
    );
  }

  if (artwork === 'pods') {
    return (
      <svg
        viewBox="0 0 240 136"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label={label}
        className="h-full w-full"
      >
        <defs>
          <linearGradient id="lfd-bg-pods" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#7c3aed" />
            <stop offset="55%" stopColor="#4f46e5" />
            <stop offset="100%" stopColor="#312e81" />
          </linearGradient>
          <radialGradient id="lfd-glow-pods" cx="50%" cy="46%" r="54%">
            <stop offset="0%" stopColor="#c4b5fd" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#c4b5fd" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="240" height="136" fill="url(#lfd-bg-pods)" />
        <rect width="240" height="136" fill="url(#lfd-glow-pods)" />
        <ellipse cx="120" cy="112" rx="52" ry="8" fill="#0f172a" opacity="0.32" />
        {/* Over-ear studio headphones */}
        <g transform="translate(56 16)">
          <path d="M22 62 C22 24, 106 24, 106 62" fill="none" stroke="#f8fafc" strokeWidth="10" strokeLinecap="round" />
          <path
            d="M32 48 C40 24, 88 24, 96 48"
            fill="none"
            stroke="#c4b5fd"
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.7"
          />
          {/* Left earcup */}
          <rect x="10" y="54" width="22" height="40" rx="11" fill="#e2e8f0" />
          <rect x="24" y="57" width="12" height="34" rx="6" fill="#1e1b4b" />
          {/* Right earcup */}
          <rect x="96" y="54" width="22" height="40" rx="11" fill="#e2e8f0" />
          <rect x="92" y="57" width="12" height="34" rx="6" fill="#1e1b4b" />
          {/* Subtle accent rings */}
          <circle cx="20" cy="74" r="4" fill="#8b5cf6" />
          <circle cx="108" cy="74" r="4" fill="#8b5cf6" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 240 136"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={label}
      className="h-full w-full"
    >
      <defs>
        <linearGradient id="lfd-bg-cam" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0d9488" />
          <stop offset="55%" stopColor="#059669" />
          <stop offset="100%" stopColor="#064e3b" />
        </linearGradient>
        <radialGradient id="lfd-glow-cam" cx="50%" cy="48%" r="55%">
          <stop offset="0%" stopColor="#6ee7b7" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#6ee7b7" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="240" height="136" fill="url(#lfd-bg-cam)" />
      <rect width="240" height="136" fill="url(#lfd-glow-cam)" />
      <ellipse cx="120" cy="112" rx="64" ry="8" fill="#0f172a" opacity="0.32" />
      {/* Compact 35mm rangefinder camera */}
      <g transform="translate(56 26)">
        {/* Top shutter & dial */}
        <rect x="16" y="4" width="18" height="8" rx="3" fill="#e2e8f0" />
        <rect x="94" y="6" width="14" height="6" rx="2" fill="#cbd5e1" />
        {/* Camera body */}
        <rect x="6" y="12" width="116" height="72" rx="12" fill="#1e293b" />
        {/* Machined aluminum top plate */}
        <path d="M18 12 H110 C117 12 122 17 122 24 V32 H6 V24 C6 17 11 12 18 12 Z" fill="#f1f5f9" />
        {/* Viewfinder + red dot */}
        <rect x="20" y="17" width="18" height="10" rx="3" fill="#0f172a" />
        <circle cx="96" cy="22" r="3.5" fill="#f97316" />
        {/* Multi-ring lens */}
        <circle cx="66" cy="54" r="24" fill="#cbd5e1" />
        <circle cx="66" cy="54" r="19" fill="#0f172a" />
        <circle cx="66" cy="54" r="13" fill="#1e293b" stroke="#34d399" strokeWidth="1.5" />
        <circle cx="66" cy="54" r="7" fill="#065f46" />
        <circle cx="62" cy="50" r="3" fill="#a7f3d0" opacity="0.85" />
      </g>
    </svg>
  );
}
