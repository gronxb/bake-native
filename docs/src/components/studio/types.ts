export interface DetectedParam {
  key: string;
  fallback: string;
}

export interface BakedHeaderDto {
  /** The little-endian file magic of binary `.baked` (bake-core `BAKED_MAGIC`). */
  magic: number;
  version: number;
  flags: number;
  nodeCount: number;
  styleSchema: number;
  kindTable: number;
  hbcIdentity: string;
  refWidth: number;
  refHeight: number;
  nodesOffset: number;
  stylesOffset: number;
  floatsOffset: number;
  floatCount: number;
  stringsOffset: number;
  stringsLen: number;
  styleCount: number;
  cssOffset: number;
  cssLen: number;
  totalBytes: number;
  detectedParams: DetectedParam[];
}

export interface ViewportDto {
  width: number;
  height: number;
  dpr: number;
  darkMode: boolean;
  rtl: boolean;
  safeInsets: [number, number, number, number];
}

export interface StatsDto {
  nodesVisited: number;
  liveNodes: number;
  paintCount: number;
  cssBytes: number;
  contentHeight: number;
}

export interface FrameDto {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TransformDto {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
  isIdentity: boolean;
}

export interface ShadowDto {
  colorArgb: number;
  offsetX: number;
  offsetY: number;
  radius: number;
  opacity: number;
  elevation: number;
}

export interface GradientDto {
  angleDeg: number;
  colors: number[];
  stops: number[];
}

export interface BgImageDto {
  url: string;
  sizeMode: number;
  repeatMode: number;
  widthAuto: boolean;
  heightAuto: boolean;
  widthPct: number;
  widthPx: number;
  heightPct: number;
  heightPx: number;
  posXpct?: number;
  posXPct: number;
  posXPx: number;
  posYPct: number;
  posYPx: number;
}

export type PaintContentDto =
  | { kind: 'box' }
  | {
      kind: 'text';
      text: string;
      colorArgb: number;
      fontSize: number;
      fontWeight: number;
      italic: boolean;
      lineHeight: number;
      textAlign: number;
      maxLines: number;
      ellipsis: boolean;
      textDecoration: number;
      letterSpacing: number;
      whiteSpace: number;
      wordBreak: number;
      overflowWrap: number;
      insets: [number, number, number, number];
    }
  | {
      kind: 'svg';
      xml: string;
      colorArgb: number;
    }
  | {
      kind: 'image';
      src: string;
      objectFit: number;
      posXPct: number;
      posXPx: number;
      posYPct: number;
      posYPx: number;
      insets: [number, number, number, number];
    }
  | {
      kind: 'chart';
      points: number[];
      lineColorArgb: number;
    }
  | {
      kind: 'control';
      controlKind: string;
      value: string;
      placeholder: string;
      checked: boolean;
      disabled: boolean;
      secure: boolean;
      numericValue: number;
      min: number;
      max: number;
      colorArgb: number;
      fontSize: number;
      fontWeight: number;
      textAlign: number;
      letterSpacing: number;
      insets: [number, number, number, number];
      appearanceAuto: boolean;
    }
  | { kind: 'header'; payload: string }
  | { kind: 'tabBar'; payload: string }
  | { kind: 'swiftUi'; payload: string }
  | { kind: 'custom'; typeId: number; payload: string; floats: number[] }
  | { kind: 'video'; payload: string };

export interface PaintRecordDto {
  nodeId: number;
  tag: string;
  viewKind: number;
  bounds: FrameDto;
  worldBox: FrameDto;
  transform: TransformDto;
  clipRect: FrameDto | null;
  contentClip: FrameDto | null;
  bgArgb: number;
  bgImage: BgImageDto | null;
  gradient: GradientDto | null;
  radius: [number, number, number, number];
  borderWidths: [number, number, number, number];
  borderColors: [number, number, number, number];
  borderStyle: number;
  backgroundClip: number;
  opacity: number;
  shadow: ShadowDto | null;
  filterBlur: number;
  backdropBlur: number;
  zIndex: number;
  handlers: number;
  content: PaintContentDto;
}

export interface InlineStyleDto {
  key: string;
  unit: string;
  value: number;
  formatted: string;
}

export interface ComputedSummaryDto {
  display: string;
  position: string;
  flexDirection: string;
  overflowX: string;
  overflowY: string;
  bgArgb: number;
  colorArgb: number;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  opacity: number;
  zIndex: number;
  radius: [number, number, number, number];
  borderWidths: [number, number, number, number];
  padding: [number, number, number, number];
  margin: [number, number, number, number];
  hidden: boolean;
}

export interface TreeNodeDto {
  id: number;
  parentId: number | null;
  tag: string;
  viewKind: string;
  classes: string[];
  text: string | null;
  imageSrc: string | null;
  customTypeId: number;
  customPayload: string | null;
  floatsCount: number;
  handlers: string[];
  frame: FrameDto;
  worldFrame: FrameDto;
  scroll: [number, number];
  scrollable: boolean;
  computed: ComputedSummaryDto;
  inlineStyles: InlineStyleDto[];
  children: TreeNodeDto[];
}

export interface ScrollContainerDto {
  nodeId: number;
  bounds: FrameDto;
  scrollX: number;
  scrollY: number;
  contentW: number;
  contentH: number;
  maxScrollX: number;
  maxScrollY: number;
}

export interface StudioSnapshot {
  header: BakedHeaderDto | null;
  viewport: ViewportDto;
  stats: StatsDto;
  rootBgArgb: number;
  rootScroll: [number, number];
  scrollContainers: ScrollContainerDto[];
  css: string;
  tree: TreeNodeDto[];
  paint: PaintRecordDto[];
}

export interface SampleEntry {
  id: string;
  name: string;
  subtitle: string;
  url: string;
  bytes: number;
  assetsBaseUrl?: string;
  defaultPreset?: string;
  exampleQueries?: Array<{ label: string; params: Record<string, string> }>;
}

export interface DevicePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  safeInsets: [number, number, number, number];
  chrome: 'ios' | 'android' | 'desktop' | 'none';
}

export function argbToCss(argb: number): string {
  const a = ((argb >>> 24) & 0xff) / 255;
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;
  if (a === 0) return 'transparent';
  if (a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function argbToHex(argb: number): string {
  const a = (argb >>> 24) & 0xff;
  const r = (argb >>> 16) & 0xff;
  const g = (argb >>> 8) & 0xff;
  const b = argb & 0xff;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  if (a === 255) return `#${hex(r)}${hex(g)}${hex(b)}`;
  return `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
