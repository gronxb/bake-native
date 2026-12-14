export type ProductArtworkId = 'runner' | 'pods' | 'cam';

export type ProductPreset = {
  readonly id: string;
  readonly artwork: ProductArtworkId;
  readonly img: string;
  readonly title: string;
  readonly price: string;
  readonly category: string;
  readonly description: string;
};

export type LaunchStage = 'launch' | 'fill' | 'frame0' | 'adopt' | 'hydrated';

export type SlotValues = {
  readonly mode: 'skeleton' | 'filled';
  readonly img: string | null;
  readonly title: string | null;
  readonly price: string | null;
};

export type PhoneSnapshotState = {
  readonly showImage: boolean;
  readonly showTitleAndPrice: boolean;
  readonly showDetails: boolean;
  readonly interactive: boolean;
  readonly filledFromQuery: boolean;
  readonly statusLabel: string;
  readonly statusTone: 'amber' | 'sky' | 'emerald';
};

export type LaunchFrameViewState = {
  readonly stage: LaunchStage;
  readonly progress: number;
  readonly product: ProductPreset;
  readonly productIndex: number;
  readonly withoutQuery: PhoneSnapshotState;
  readonly withQuery: PhoneSnapshotState;
  readonly slotsFilling: boolean;
  readonly beforeJs: boolean;
};

/** Duration of one product cycle in milliseconds before advancing to the next product. */
export const CYCLE_DURATION_MS = 5600;

/** Representative progress positions for direct phase jumps and reduced-motion mode. */
export const STAGE_PROGRESS = {
  frame0: 0.42,
  hydrated: 0.88,
} as const;

export const PRODUCT_PRESETS: readonly ProductPreset[] = [
  {
    id: '42',
    artwork: 'runner',
    img: 'https://cdn.shop.dev/runner.webp',
    title: 'Air Runner',
    price: '$149',
    category: 'Footwear',
    description: 'Knit upper with responsive foam cushioning.',
  },
  {
    id: '88',
    artwork: 'pods',
    img: 'https://cdn.shop.dev/pods.webp',
    title: 'Studio Pods',
    price: '$229',
    category: 'Audio',
    description: 'Adaptive noise control with 36-hour battery.',
  },
  {
    id: '15',
    artwork: 'cam',
    img: 'https://cdn.shop.dev/cam.webp',
    title: 'Pocket 35mm',
    price: '$380',
    category: 'Camera',
    description: 'Fixed f/2.8 glass lens in machined aluminum.',
  },
] as const;

export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function stageForProgress(rawProgress: number): LaunchStage {
  const p = clampProgress(rawProgress);
  if (p < 0.08) return 'launch';
  if (p < 0.2) return 'fill';
  if (p < 0.64) return 'frame0';
  if (p < 0.78) return 'adopt';
  return 'hydrated';
}

export function resolveSlotValues(product: ProductPreset, includeQuery: boolean): SlotValues {
  if (!includeQuery) {
    return { mode: 'skeleton', img: null, title: null, price: null };
  }
  return {
    mode: 'filled',
    img: product.img,
    title: product.title,
    price: product.price,
  };
}

export function formatLaunchUrl(product: ProductPreset, includeQuery: boolean): string {
  const base = `/product/${product.id}`;
  if (!includeQuery) return base;
  const title = product.title.replaceAll(' ', '+');
  return `${base}?img=${product.img}&title=${title}&price=${product.price}`;
}

export function nextProductIndex(currentIndex: number, total = PRODUCT_PRESETS.length): number {
  if (total <= 0) return 0;
  return ((currentIndex % total) + total + 1) % total;
}

export function resolveLaunchFrameState(rawProgress: number, rawProductIndex: number): LaunchFrameViewState {
  const progress = clampProgress(rawProgress);
  const total = PRODUCT_PRESETS.length;
  const productIndex = ((rawProductIndex % total) + total) % total;
  const product = PRODUCT_PRESETS[productIndex] ?? PRODUCT_PRESETS[0]!;
  const stage = stageForProgress(progress);

  const beforeJs = stage === 'launch' || stage === 'fill' || stage === 'frame0';
  const slotsFilled = stage !== 'launch';
  const jsRunning = stage === 'adopt' || stage === 'hydrated';
  const fetchDone = stage === 'hydrated';

  const withoutQuery: PhoneSnapshotState = {
    showImage: fetchDone,
    showTitleAndPrice: fetchDone,
    showDetails: fetchDone,
    interactive: jsRunning,
    filledFromQuery: false,
    statusLabel:
      stage === 'launch' || stage === 'fill' || stage === 'frame0'
        ? 'Frame 0 · All skeleton'
        : stage === 'adopt'
          ? 'JS running · Fetching…'
          : 'JS fetched · Content filled',
    statusTone: beforeJs ? 'amber' : stage === 'adopt' ? 'sky' : 'emerald',
  };

  const withQuery: PhoneSnapshotState = {
    showImage: slotsFilled,
    showTitleAndPrice: slotsFilled,
    showDetails: fetchDone,
    interactive: jsRunning,
    filledFromQuery: slotsFilled,
    statusLabel:
      stage === 'launch'
        ? 'Opening .baked snapshot…'
        : stage === 'fill' || stage === 'frame0'
          ? 'Frame 0 · Dynamic image (no JS)'
          : stage === 'adopt'
            ? 'JS adopted · 0 views recreated'
            : 'JS live · Details loaded',
    statusTone: stage === 'launch' ? 'amber' : stage === 'adopt' ? 'sky' : 'emerald',
  };

  return {
    stage,
    progress,
    product,
    productIndex,
    withoutQuery,
    withQuery,
    slotsFilling: stage === 'fill' || stage === 'frame0',
    beforeJs,
  };
}
