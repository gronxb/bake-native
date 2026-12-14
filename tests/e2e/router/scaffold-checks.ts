import { PNG } from 'pngjs';

export type Rect = { x: number; y: number; width: number; height: number };

export type AndroidUiNode = {
  text: string;
  contentDesc: string;
  className: string;
  resourceId: string;
  clickable: boolean;
  selected: boolean;
  bounds: Rect | null;
};

export type IosSnapshotNode = {
  index?: number;
  parentIndex?: number;
  ref?: string;
  kind?: string;
  type: string;
  label: string;
  value?: string;
  identifier?: string;
  selected: boolean;
  rect: Rect | null;
};

export type BodyContrastResult = {
  sampled: number;
  distinctFromBackground: number;
  ratio: number;
  backgroundRgb: [number, number, number];
};

function decodeXmlAttr(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function parseAndroidBounds(raw: string): Rect | null {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(raw.trim());
  if (!match) return null;
  const x1 = Number(match[1]);
  const y1 = Number(match[2]);
  const x2 = Number(match[3]);
  const y2 = Number(match[4]);
  const width = Math.max(0, x2 - x1);
  const height = Math.max(0, y2 - y1);
  return { x: x1, y: y1, width, height };
}

export function rectCenter(rect: Rect): { x: number; y: number } {
  return {
    x: Math.round(rect.x + rect.width / 2),
    y: Math.round(rect.y + rect.height / 2),
  };
}

/**
 * Parses Android `uiautomator dump` XML into flat accessibility nodes.
 */
export function parseAndroidUiDump(xml: string): AndroidUiNode[] {
  const nodes: AndroidUiNode[] = [];
  const tagPattern = /<node\b([^>]*?)\/?>/g;
  const attrPattern = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagPattern.exec(xml)) !== null) {
    const attrs: Record<string, string> = {};
    let attrMatch: RegExpExecArray | null;
    attrPattern.lastIndex = 0;
    while ((attrMatch = attrPattern.exec(tagMatch[1])) !== null) {
      attrs[attrMatch[1]] = decodeXmlAttr(attrMatch[2]);
    }
    nodes.push({
      text: attrs.text ?? '',
      contentDesc: attrs['content-desc'] ?? '',
      className: attrs.class ?? '',
      resourceId: attrs['resource-id'] ?? '',
      clickable: attrs.clickable === 'true',
      selected: attrs.selected === 'true',
      bounds: attrs.bounds ? parseAndroidBounds(attrs.bounds) : null,
    });
  }
  return nodes;
}

/**
 * Parses `agent-device snapshot --json` output into normalized iOS accessibility nodes.
 */
export function parseIosSnapshot(raw: string | { data?: { nodes?: unknown[] }; nodes?: unknown[] }): IosSnapshotNode[] {
  const parsed = typeof raw === 'string' ? JSON.parse(raw.slice(Math.max(0, raw.indexOf('{')))) : raw;
  const list = Array.isArray(parsed?.data?.nodes)
    ? parsed.data.nodes
    : Array.isArray(parsed?.nodes)
      ? parsed.nodes
      : [];
  return list.map((item: Record<string, unknown>) => {
    const rawRect = item.rect as Partial<Rect> | undefined;
    const rect =
      rawRect &&
      typeof rawRect.x === 'number' &&
      typeof rawRect.y === 'number' &&
      typeof rawRect.width === 'number' &&
      typeof rawRect.height === 'number'
        ? { x: rawRect.x, y: rawRect.y, width: rawRect.width, height: rawRect.height }
        : null;
    const traits = Array.isArray(item.traits) ? item.traits.map(String) : [];
    const selected = Boolean(item.selected) || traits.includes('selected');
    return {
      index: typeof item.index === 'number' ? item.index : undefined,
      parentIndex: typeof item.parentIndex === 'number' ? item.parentIndex : undefined,
      ref: typeof item.ref === 'string' ? item.ref : undefined,
      kind: typeof item.kind === 'string' ? item.kind : undefined,
      type: String(item.type ?? item.kind ?? item.role ?? ''),
      label: String(item.label ?? item.name ?? item.identifier ?? ''),
      value: typeof item.value === 'string' ? item.value : undefined,
      identifier: typeof item.identifier === 'string' ? item.identifier : undefined,
      selected,
      rect,
    };
  });
}

/**
 * Measures how many pixels inside the screen's body region differ visibly from the body's
 * background corner color. Guards against regressions where a pushed or popped screen stays
 * invisible (e.g., stuck alpha = 0) while still appearing in the accessibility tree.
 */
export function analyzeBodyContrast(png: PNG, region?: Partial<Rect>): BodyContrastResult {
  const x0 = Math.max(0, Math.round(region?.x ?? png.width * 0.08));
  const y0 = Math.max(0, Math.round(region?.y ?? png.height * 0.2));
  const width = Math.max(1, Math.round(region?.width ?? png.width * 0.84));
  const height = Math.max(1, Math.round(region?.height ?? png.height * 0.56));
  const x1 = Math.min(png.width - 1, x0 + width);
  const y1 = Math.min(png.height - 1, y0 + height);

  const bgIdx = (y0 * png.width + x0) * 4;
  const bgR = png.data[bgIdx] ?? 255;
  const bgG = png.data[bgIdx + 1] ?? 255;
  const bgB = png.data[bgIdx + 2] ?? 255;

  const step = Math.max(1, Math.floor(Math.min(width, height) / 140));
  let sampled = 0;
  let distinctFromBackground = 0;

  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      const idx = (y * png.width + x) * 4;
      const dr = Math.abs(png.data[idx] - bgR);
      const dg = Math.abs(png.data[idx + 1] - bgG);
      const db = Math.abs(png.data[idx + 2] - bgB);
      sampled++;
      if (dr + dg + db > 45) distinctFromBackground++;
    }
  }

  return {
    sampled,
    distinctFromBackground,
    ratio: sampled > 0 ? distinctFromBackground / sampled : 0,
    backgroundRgb: [bgR, bgG, bgB],
  };
}

export function assertNonBlankBody(png: PNG, label: string, region?: Partial<Rect>): BodyContrastResult {
  const stats = analyzeBodyContrast(png, region);
  if (stats.distinctFromBackground < 25 || stats.ratio < 0.005) {
    throw new Error(
      `${label}: screen body appears blank/invisible (distinct=${stats.distinctFromBackground}/${stats.sampled}, ratio=${stats.ratio.toFixed(4)}, bg=rgb(${stats.backgroundRgb.join(',')}))`,
    );
  }
  return stats;
}

export type BrandLogoColorResult = {
  sampled: number;
  warmColoredPixels: number;
  darkNeutralPixels: number;
  region: Rect;
};

/**
 * Verifies that the BakeNative inline `<svg>` logo rendered to the left of the `"BakeNative"` label
 * carries its inherited `light-dark(#c64d21, #ff8956)` terracotta tint instead of falling back to
 * solid black `#000000` (e.g. Android `currentColor` JNI regression).
 */
export function analyzeBrandLogoColor(png: PNG, brandLabelBounds: Rect): BrandLogoColorResult {
  // The 32dp logo sits immediately to the left of the `"BakeNative"` text with a 6dp gap.
  const logoSpan = Math.max(16, Math.round(brandLabelBounds.height * 1.6));
  const x0 = Math.max(0, brandLabelBounds.x - logoSpan - Math.round(brandLabelBounds.height * 0.4));
  const x1 = Math.max(x0 + 1, Math.min(png.width - 1, brandLabelBounds.x - 1));
  const padY = Math.round(brandLabelBounds.height * 0.35);
  const y0 = Math.max(0, brandLabelBounds.y - padY);
  const y1 = Math.min(png.height - 1, brandLabelBounds.y + brandLabelBounds.height + padY);

  let sampled = 0;
  let warmColoredPixels = 0;
  let darkNeutralPixels = 0;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * png.width + x) * 4;
      const r = png.data[idx] ?? 0;
      const g = png.data[idx + 1] ?? 0;
      const b = png.data[idx + 2] ?? 0;
      sampled++;
      // Terracotta orange (#c64d21 light / #ff8956 dark) has strong red-over-blue chroma.
      if (r >= 135 && r - b >= 60 && r - g >= 35) {
        warmColoredPixels++;
      } else if (r < 60 && g < 60 && b < 60 && Math.max(r, g, b) - Math.min(r, g, b) < 20) {
        darkNeutralPixels++;
      }
    }
  }

  return {
    sampled,
    warmColoredPixels,
    darkNeutralPixels,
    region: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
  };
}

export function assertBrandLogoColored(png: PNG, brandLabelBounds: Rect, label: string): BrandLogoColorResult {
  const stats = analyzeBrandLogoColor(png, brandLabelBounds);
  if (stats.warmColoredPixels < 20) {
    throw new Error(
      `${label}: BakeNative SVG logo appears uncolored/black (warmPixels=${stats.warmColoredPixels}, darkNeutralPixels=${stats.darkNeutralPixels}, sampled=${stats.sampled}, region=${JSON.stringify(stats.region)})`,
    );
  }
  return stats;
}

export type TransitionMotionResult = {
  framesChecked: number;
  intermediateFrames: number;
  bestFrameIndex: number;
  bestMinEndpointDiffRatio: number;
};

type BandOptions = {
  yStartRatio: number;
  yEndRatio: number;
  maxSamplesPerAxis: number;
  colorDeltaThreshold: number;
};

const FULL_BODY_BAND: BandOptions = {
  // Exclude the top status bar (~6%) so clock/signal changes cannot spoof a screen transition.
  yStartRatio: 0.06,
  yEndRatio: 0.96,
  maxSamplesPerAxis: 80,
  colorDeltaThreshold: 36,
};

const NATIVE_HEADER_BAND: BandOptions = {
  // Strictly inside the native 56dp header bar (below status bar, above page body seam).
  yStartRatio: 0.055,
  yEndRatio: 0.095,
  maxSamplesPerAxis: 120,
  colorDeltaThreshold: 24,
};

function frameDiffRatio(a: PNG, b: PNG, band: BandOptions = FULL_BODY_BAND): number {
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  if (width <= 0 || height <= 0) return 0;
  const y0 = Math.round(height * band.yStartRatio);
  const y1 = Math.max(y0 + 1, Math.round(height * band.yEndRatio));
  const stepX = Math.max(1, Math.floor(width / band.maxSamplesPerAxis));
  const stepY = Math.max(1, Math.floor((y1 - y0) / band.maxSamplesPerAxis));
  let sampled = 0;
  let changed = 0;
  for (let y = y0; y < y1; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      const delta =
        Math.abs((a.data[ia] ?? 0) - (b.data[ib] ?? 0)) +
        Math.abs((a.data[ia + 1] ?? 0) - (b.data[ib + 1] ?? 0)) +
        Math.abs((a.data[ia + 2] ?? 0) - (b.data[ib + 2] ?? 0));
      sampled++;
      if (delta > band.colorDeltaThreshold) changed++;
    }
  }
  return sampled > 0 ? changed / sampled : 0;
}

/**
 * Checks that a recorded transition sequence contains at least one genuine intermediate animation
 * frame that differs visibly from both the settled `before` screen and the settled `after` screen.
 * Catches 0ms snap regressions where Android FragmentManager skips transitions (e.g. `isLaidOut=false`).
 */
export function analyzeTransitionMotion(
  before: PNG,
  after: PNG,
  frames: readonly PNG[],
  minEndpointDiffRatio = 0.012,
  band: BandOptions = FULL_BODY_BAND,
): TransitionMotionResult {
  let intermediateFrames = 0;
  let bestFrameIndex = -1;
  let bestMinEndpointDiffRatio = 0;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const diffBefore = frameDiffRatio(frame, before, band);
    const diffAfter = frameDiffRatio(frame, after, band);
    const minDiff = Math.min(diffBefore, diffAfter);
    if (minDiff > bestMinEndpointDiffRatio) {
      bestMinEndpointDiffRatio = minDiff;
      bestFrameIndex = i;
    }
    if (minDiff >= minEndpointDiffRatio) {
      intermediateFrames++;
    }
  }

  return {
    framesChecked: frames.length,
    intermediateFrames,
    bestFrameIndex,
    bestMinEndpointDiffRatio,
  };
}

export function assertAnimatedTransition(
  before: PNG,
  after: PNG,
  frames: readonly PNG[],
  label: string,
  minEndpointDiffRatio = 0.012,
  minIntermediateFrames = 2,
): TransitionMotionResult {
  const stats = analyzeTransitionMotion(before, after, frames, minEndpointDiffRatio, FULL_BODY_BAND);
  if (stats.intermediateFrames < minIntermediateFrames) {
    throw new Error(
      `${label}: transition snapped without sufficient intermediate animation frames (intermediate=${stats.intermediateFrames}/${minIntermediateFrames}, checked=${stats.framesChecked}, bestMinEndpointDiff=${stats.bestMinEndpointDiffRatio.toFixed(4)}, threshold=${minEndpointDiffRatio})`,
    );
  }
  return stats;
}

/**
 * Verifies that the native header band itself animates during a push/pop transition rather than
 * staying frozen in an Activity ActionBar and snapping its title text only after `onResume()`.
 */
export function analyzeHeaderTransitionMotion(
  before: PNG,
  after: PNG,
  frames: readonly PNG[],
  minEndpointDiffRatio = 0.005,
): TransitionMotionResult {
  return analyzeTransitionMotion(before, after, frames, minEndpointDiffRatio, NATIVE_HEADER_BAND);
}

export function assertHeaderAnimatesWithPage(
  before: PNG,
  after: PNG,
  frames: readonly PNG[],
  label: string,
  minEndpointDiffRatio = 0.005,
  minIntermediateFrames = 2,
): TransitionMotionResult {
  const stats = analyzeHeaderTransitionMotion(before, after, frames, minEndpointDiffRatio);
  if (stats.intermediateFrames < minIntermediateFrames) {
    throw new Error(
      `${label}: native header stayed static instead of animating with the page (intermediate=${stats.intermediateFrames}/${minIntermediateFrames}, checked=${stats.framesChecked}, bestMinEndpointDiff=${stats.bestMinEndpointDiffRatio.toFixed(4)}, threshold=${minEndpointDiffRatio})`,
    );
  }
  return stats;
}

const ANDROID_HEADER_MAX_Y_RATIO = 0.18;
const ANDROID_TABBAR_MIN_Y_RATIO = 0.8;

export type AndroidRouterState = {
  headerTitle: string | null;
  backButton: AndroidUiNode | null;
  tabBarVisible: boolean;
  tabs: AndroidUiNode[];
  selectedTab: string | null;
};

export function inspectAndroidRouterState(nodes: AndroidUiNode[], screenHeight: number): AndroidRouterState {
  const headerMaxY = screenHeight * ANDROID_HEADER_MAX_Y_RATIO;
  const tabBarMinY = screenHeight * ANDROID_TABBAR_MIN_Y_RATIO;

  const headerTitleNode =
    nodes.find(
      (n) =>
        n.className === 'android.widget.TextView' &&
        n.text.length > 0 &&
        n.bounds !== null &&
        n.bounds.y + n.bounds.height <= headerMaxY,
    ) ?? null;

  const backButton =
    nodes.find((n) => {
      if (!n.clickable || !n.bounds) return false;
      if (n.bounds.y + n.bounds.height > headerMaxY) return false;
      if (n.bounds.x > 160) return false;
      const desc = (n.contentDesc || n.text).toLowerCase();
      return desc === 'navigate up' || desc === 'back';
    }) ?? null;

  const tabWidget = nodes.find(
    (n) =>
      n.className === 'android.widget.TabWidget' &&
      n.bounds !== null &&
      n.bounds.width > 0 &&
      n.bounds.height > 0 &&
      n.bounds.y >= tabBarMinY,
  );

  const tabs = nodes.filter(
    (n) =>
      n.clickable &&
      n.contentDesc.length > 0 &&
      n.bounds !== null &&
      n.bounds.width > 0 &&
      n.bounds.height > 0 &&
      n.bounds.y >= tabBarMinY,
  );

  const selectedTab = tabs.find((t) => t.selected)?.contentDesc ?? null;

  return {
    headerTitle: headerTitleNode?.text ?? null,
    backButton,
    tabBarVisible: Boolean(tabWidget) || tabs.length >= 2,
    tabs,
    selectedTab,
  };
}

export type IosRouterState = {
  headerTitle: string | null;
  backButton: IosSnapshotNode | null;
  tabBarVisible: boolean;
  tabs: IosSnapshotNode[];
  selectedTab: string | null;
  selectedTabs: string[];
};

export function inspectIosRouterState(nodes: IosSnapshotNode[]): IosRouterState {
  const isNav = (n: IosSnapshotNode) =>
    n.kind === 'navigation-bar' || n.type === 'navigation-bar' || n.type === 'NavigationBar';
  const isTabBar = (n: IosSnapshotNode) => n.kind === 'tab-bar' || n.type === 'tab-bar' || n.type === 'TabBar';
  const isButton = (n: IosSnapshotNode) =>
    n.kind === 'button' || n.type === 'button' || n.type === 'Button' || n.type === 'tab';
  const isText = (n: IosSnapshotNode) => n.kind === 'text' || n.type === 'text' || n.type === 'StaticText';

  const navIndex = nodes.findIndex(isNav);
  const navNode = navIndex >= 0 ? nodes[navIndex] : null;
  const tabBarIndex = nodes.findIndex(isTabBar);
  const tabBarNode = tabBarIndex >= 0 ? nodes[tabBarIndex] : null;

  let headerTitle: string | null = navNode ? navNode.label || navNode.identifier || null : null;
  let backButton: IosSnapshotNode | null = null;
  if (navIndex >= 0 && navNode) {
    for (let i = navIndex + 1; i < nodes.length; i++) {
      const node = nodes[i];
      if (navNode.index !== undefined && node.parentIndex !== undefined) {
        if (node.parentIndex !== navNode.index) continue;
      } else if (
        node.kind === 'scroll-area' ||
        node.type === 'scroll-area' ||
        node.type === 'ScrollView' ||
        isTabBar(node)
      ) {
        break;
      }
      if (!headerTitle && isText(node) && node.label) headerTitle = node.label;
      if (!backButton && isButton(node)) backButton = node;
    }
  }

  const tabs: IosSnapshotNode[] = [];
  if (tabBarIndex >= 0 && tabBarNode) {
    for (let i = tabBarIndex + 1; i < nodes.length; i++) {
      const node = nodes[i];
      if (tabBarNode.index !== undefined && node.parentIndex !== undefined) {
        if (node.parentIndex !== tabBarNode.index) continue;
      }
      if (isButton(node)) {
        tabs.push(node);
      }
    }
  }

  const selectedTabs = tabs.filter((t) => t.selected).map((t) => t.label);

  return {
    headerTitle,
    backButton,
    tabBarVisible: tabBarIndex >= 0 && tabs.length > 0,
    tabs,
    selectedTab: selectedTabs[0] ?? null,
    selectedTabs,
  };
}

export function findAndroidTextNode(nodes: AndroidUiNode[], text: string): AndroidUiNode | null {
  return nodes.find((n) => n.text === text || n.contentDesc === text) ?? null;
}

export function findAndroidClickableNode(nodes: AndroidUiNode[], text: string): AndroidUiNode | null {
  return (
    nodes.find((n) => n.clickable && (n.text === text || n.contentDesc === text)) ??
    nodes.find((n) => n.text === text || n.contentDesc === text) ??
    null
  );
}
