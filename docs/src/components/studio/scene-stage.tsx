'use client';

import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { Image as ImageIcon, Play, RefreshCw, ShoppingBag } from 'lucide-react';
import {
  argbToCss,
  type DevicePreset,
  type FrameDto,
  type GradientDto,
  type PaintRecordDto,
  type ScrollContainerDto,
  type ShadowDto,
  type StudioSnapshot,
  type TreeNodeDto,
} from './types';
import { isHiddenSwiftUiSheet, parseSwiftUiPayload, SwiftUiPreview } from './swiftui-preview';

interface SceneStageProps {
  snapshot: StudioSnapshot;
  preset: DevicePreset;
  zoom: number;
  wireframe: boolean;
  selectedNodeId: number | null;
  hoveredNodeId: number | null;
  previewSwiftSheetId: number | null;
  localAssets: Record<string, string>;
  sampleAssetsBaseUrl?: string;
  onSelectNode: (id: number | null) => void;
  onHoverNode: (id: number | null) => void;
  onScrollContainer: (nodeId: number, scrollX: number, scrollY: number) => void;
}

function gradientToCss(g: GradientDto | null): string | undefined {
  if (!g || g.colors.length < 2) return undefined;
  const stops = g.colors.map((c, i) => {
    const pct = g.stops[i] !== undefined ? `${(g.stops[i] * 100).toFixed(1)}%` : '';
    return `${argbToCss(c)} ${pct}`.trim();
  });
  return `linear-gradient(${g.angleDeg}deg, ${stops.join(', ')})`;
}

function shadowToCss(s: ShadowDto | null): string | undefined {
  if (!s) return undefined;
  const baseA = ((s.colorArgb >>> 24) & 0xff) / 255;
  const effA = Math.max(0, Math.min(1, baseA * (s.opacity > 0 ? s.opacity : 1)));
  const r = (s.colorArgb >>> 16) & 0xff;
  const g = (s.colorArgb >>> 8) & 0xff;
  const b = s.colorArgb & 0xff;
  if (effA <= 0 && s.elevation <= 0) return undefined;
  const blur = s.radius > 0 ? s.radius * 2 : s.elevation * 2;
  const oy = s.offsetY || s.elevation * 0.5;
  return `${s.offsetX}px ${oy}px ${blur}px rgba(${r}, ${g}, ${b}, ${effA.toFixed(3)})`;
}

function borderStyleName(code: number): CSSProperties['borderStyle'] {
  if (code === 1) return 'dashed';
  if (code === 2) return 'dotted';
  if (code === 3) return 'none';
  return 'solid';
}

function textAlignName(code: number): CSSProperties['textAlign'] {
  if (code === 1) return 'center';
  if (code === 2) return 'right';
  if (code === 3) return 'justify';
  return 'left';
}

function objectFitName(code: number): CSSProperties['objectFit'] {
  if (code === 1) return 'contain';
  if (code === 2) return 'fill';
  if (code === 3) return 'none';
  if (code === 4) return 'scale-down';
  return 'cover';
}

function resolveImageUrl(
  src: string,
  localAssets: Record<string, string>,
  sampleAssetsBaseUrl?: string,
): string | null {
  if (!src) return null;
  if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:') || src.startsWith('blob:')) {
    return src;
  }
  const normalized = src
    .replace(/^asset:\/\//i, '')
    .replace(/^\.\//, '')
    .replace(/^\//, '');
  if (localAssets[normalized]) return localAssets[normalized];
  const base = normalized.split('/').pop();
  if (base && localAssets[base]) return localAssets[base];
  if (sampleAssetsBaseUrl && base) {
    return `${sampleAssetsBaseUrl.replace(/\/$/, '')}/${base}`;
  }
  return null;
}

function sanitizeSvgMarkup(xml: string, colorCss: string): string {
  if (!xml) return '';
  // Ensure the root <svg> fills its Rust-computed bounds cleanly and inherits color
  return xml.replace(/<svg\b([^>]*)>/i, (_match, attrs: string) => {
    const cleanAttrs = attrs.replace(/\bwidth\s*=\s*"[^"]*"/gi, '').replace(/\bheight\s*=\s*"[^"]*"/gi, '');
    return `<svg${cleanAttrs} width="100%" height="100%" style="display:block;color:${colorCss}">`;
  });
}

function ChartSparkline({ points, colorArgb, w, h }: { points: number[]; colorArgb: number; w: number; h: number }) {
  if (points.length < 2 || w <= 1 || h <= 1) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  const span = max - min || 1;
  const pad = 2;
  const innerW = Math.max(1, w - pad * 2);
  const innerH = Math.max(1, h - pad * 2);
  const coords = points.map((p, i) => {
    const x = pad + (i / (points.length - 1)) * innerW;
    const y = pad + (1 - (p - min) / span) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const color = argbToCss(colorArgb);
  const areaPoints = `${pad},${h - pad} ${coords.join(' ')} ${w - pad},${h - pad}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', overflow: 'visible' }}>
      <polygon points={areaPoints} fill={color} fillOpacity={0.12} />
      <polyline
        points={coords.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HeaderItemIcon({ systemImage }: { systemImage?: string }) {
  if (!systemImage) return null;
  const lower = systemImage.toLowerCase();
  if (lower.includes('clockwise') || lower.includes('refresh')) return <RefreshCw size={16} strokeWidth={1.85} />;
  if (lower.includes('bag')) return <ShoppingBag size={16} strokeWidth={1.85} />;
  return null;
}

function NativeHeaderBar({ payload, darkMode, safeTop }: { payload: string; darkMode: boolean; safeTop: number }) {
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(payload);
  } catch {
    data = {};
  }
  const transparent = Boolean(data.transparent);
  const title = String(data.title ?? '');
  const subtitle = data.subtitle ? String(data.subtitle) : null;
  const largeTitle = Boolean(data.largeTitle);
  const shadowVisible = data.shadowVisible !== false;
  const rightItems = Array.isArray(data.rightItems) ? data.rightItems : [];
  const leftItems = Array.isArray(data.leftItems) ? data.leftItems : [];
  const bg = transparent ? 'transparent' : darkMode ? 'rgba(11,11,11,0.92)' : 'rgba(255,255,255,0.92)';
  const fg = transparent ? '#ffffff' : darkMode ? '#f4f4f3' : '#141414';
  const tint = transparent ? '#ffffff' : darkMode ? '#f4f4f3' : '#141414';
  const border = darkMode ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)';

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingInline: 16,
        paddingTop: safeTop,
        boxSizing: 'border-box',
        backgroundColor: bg,
        backdropFilter: transparent ? undefined : 'blur(14px)',
        borderBottom: transparent || !shadowVisible ? undefined : `1px solid ${border}`,
        color: fg,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 40 }}>
        {leftItems.map((it: any, idx: number) => (
          <span
            key={it.id ?? idx}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 14, fontWeight: 500, color: tint }}
          >
            <HeaderItemIcon systemImage={it.systemImage} />
            {!it.systemImage && (it.title || '‹')}
          </span>
        ))}
        {largeTitle && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{title}</span>
            {subtitle && <span style={{ fontSize: 11, opacity: 0.65 }}>{subtitle}</span>}
          </div>
        )}
      </div>
      {!largeTitle && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
          {subtitle && <span style={{ fontSize: 11, opacity: 0.65 }}>{subtitle}</span>}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 40, justifyContent: 'flex-end' }}>
        {rightItems.map((it: any, idx: number) => (
          <span
            key={it.id ?? idx}
            title={it.title}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 14,
              fontWeight: 600,
              color: tint,
              opacity: it.disabled ? 0.4 : 1,
            }}
          >
            <HeaderItemIcon systemImage={it.systemImage} />
            {!it.systemImage && (it.title || '•••')}
            {it.badge && (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: '1px 5px',
                  borderRadius: 99,
                  backgroundColor: darkMode ? '#f4f4f3' : '#141414',
                  color: darkMode ? '#141414' : '#ffffff',
                }}
              >
                {String(it.badge)}
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

function NativeTabBarChrome({ payload, darkMode }: { payload: string; darkMode: boolean }) {
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(payload);
  } catch {
    data = {};
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const bg = darkMode ? 'rgba(24,25,31,0.94)' : 'rgba(249,249,251,0.94)';
  const tint = darkMode ? '#ff8956' : '#b4421c';
  const muted = darkMode ? '#8e8e93' : '#6e6e73';
  const border = darkMode ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)';
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-around',
        backgroundColor: bg,
        borderTop: `1px solid ${border}`,
        backdropFilter: 'blur(14px)',
      }}
    >
      {items.map((it: any, idx: number) => {
        const active = Boolean(it.selected) || (data.selectedId && data.selectedId === it.id);
        return (
          <div
            key={it.id ?? idx}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 2,
              color: active ? tint : muted,
              fontSize: 11,
              fontWeight: active ? 600 : 500,
            }}
          >
            <div
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                backgroundColor: active ? tint : muted,
                opacity: active ? 0.22 : 0.16,
              }}
            />
            <span>{String(it.title ?? it.id ?? '')}</span>
          </div>
        );
      })}
    </div>
  );
}

function findNodeInTree(nodes: TreeNodeDto[], id: number | null): TreeNodeDto | null {
  if (id === null) return null;
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findNodeInTree(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function clipPathFromFrame(clip: FrameDto | null, bounds: FrameDto): string | undefined {
  if (!clip) return undefined;
  const top = Math.max(0, clip.y - bounds.y);
  const left = Math.max(0, clip.x - bounds.x);
  const right = Math.max(0, bounds.x + bounds.w - (clip.x + clip.w));
  const bottom = Math.max(0, bounds.y + bounds.h - (clip.y + clip.h));
  if (top <= 0.1 && left <= 0.1 && right <= 0.1 && bottom <= 0.1) return undefined;
  return `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px)`;
}

export function SceneStage({
  snapshot,
  preset,
  zoom,
  wireframe,
  selectedNodeId,
  hoveredNodeId,
  previewSwiftSheetId,
  localAssets,
  sampleAssetsBaseUrl,
  onSelectNode,
  onHoverNode,
  onScrollContainer,
}: SceneStageProps) {
  const viewportElRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onScrollRef = useRef(onScrollContainer);
  onScrollRef.current = onScrollContainer;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startScrollX: number;
    startScrollY: number;
    target: ScrollContainerDto;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const { viewport, paint, rootBgArgb, scrollContainers } = snapshot;
  const selectedTreeNode = useMemo(
    () => findNodeInTree(snapshot.tree, selectedNodeId),
    [snapshot.tree, selectedNodeId],
  );

  const rootBg = rootBgArgb >>> 24 > 0 ? argbToCss(rootBgArgb) : viewport.darkMode ? '#09090b' : '#ffffff';

  const pickScrollTarget = (vpX: number, vpY: number, dx: number, dy: number): ScrollContainerDto | null => {
    const list = snapshotRef.current.scrollContainers ?? [];
    if (list.length === 0) return null;

    const hits = list.filter(
      (c) => vpX >= c.bounds.x && vpX <= c.bounds.x + c.bounds.w && vpY >= c.bounds.y && vpY <= c.bounds.y + c.bounds.h,
    );
    const candidates = hits.length > 0 ? hits : list;

    for (const c of candidates) {
      const canY =
        Math.abs(dy) >= Math.abs(dx) &&
        c.maxScrollY > 1 &&
        ((dy > 0 && c.scrollY < c.maxScrollY - 0.5) || (dy < 0 && c.scrollY > 0.5));
      const canX =
        Math.abs(dx) > Math.abs(dy) &&
        c.maxScrollX > 1 &&
        ((dx > 0 && c.scrollX < c.maxScrollX - 0.5) || (dx < 0 && c.scrollX > 0.5));
      if (canY || canX) return c;
    }
    return candidates[0] ?? null;
  };

  useEffect(() => {
    const el = viewportElRef.current;
    if (!el) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      const list = snapshotRef.current.scrollContainers ?? [];
      if (list.length === 0) return;

      const rect = el.getBoundingClientRect();
      const z = zoomRef.current || 1;
      const vpX = (e.clientX - rect.left) / z;
      const vpY = (e.clientY - rect.top) / z;
      const dx = e.deltaX;
      const dy = e.deltaY;

      const target = pickScrollTarget(vpX, vpY, dx, dy);
      if (!target) return;

      e.preventDefault();
      e.stopPropagation();

      const nextX = Math.max(0, Math.min(target.maxScrollX, target.scrollX + dx));
      const nextY = Math.max(0, Math.min(target.maxScrollY, target.scrollY + dy));
      if (Math.abs(nextX - target.scrollX) > 0.25 || Math.abs(nextY - target.scrollY) > 0.25) {
        onScrollRef.current(target.nodeId, nextX, nextY);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = viewportElRef.current;
    if (!el) return;
    const list = snapshotRef.current.scrollContainers ?? [];
    if (list.length === 0) return;
    const rect = el.getBoundingClientRect();
    const z = zoomRef.current || 1;
    const vpX = (e.clientX - rect.left) / z;
    const vpY = (e.clientY - rect.top) / z;
    const target = pickScrollTarget(vpX, vpY, 0, 1) ?? list[0];
    if (!target) return;
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startScrollX: target.scrollX,
      startScrollY: target.scrollY,
      target,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    const z = zoomRef.current || 1;
    const dx = (d.startClientX - e.clientX) / z;
    const dy = (d.startClientY - e.clientY) / z;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    if (!d.moved) {
      d.moved = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    const nextX = Math.max(0, Math.min(d.target.maxScrollX, d.startScrollX + dx));
    const nextY = Math.max(0, Math.min(d.target.maxScrollY, d.startScrollY + dy));
    onScrollContainer(d.target.nodeId, nextX, nextY);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.moved) {
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
    dragRef.current = null;
  };

  const hasIosChrome = preset.chrome === 'ios';
  const hasDesktopChrome = preset.chrome === 'desktop';
  const iosTopChromeH = hasIosChrome && viewport.safeInsets[0] >= 40 ? 44 : 0;
  const outerRadius = hasIosChrome ? 40 : preset.chrome === 'android' ? 28 : hasDesktopChrome ? 12 : 20;

  const previewSheetRecord = useMemo(() => {
    if (previewSwiftSheetId === null) return null;
    return paint.find((r) => r.nodeId === previewSwiftSheetId && r.content.kind === 'swiftUi') ?? null;
  }, [paint, previewSwiftSheetId]);

  return (
    <div
      className="relative flex flex-col items-center select-none"
      style={{
        transform: `scale(${zoom})`,
        transformOrigin: 'top center',
      }}
    >
      {/* Device shell */}
      <div
        className="relative overflow-hidden transition-colors"
        style={{
          width: viewport.width,
          height: hasDesktopChrome ? viewport.height + 32 : viewport.height + iosTopChromeH,
          borderRadius: outerRadius,
          border: '1px solid var(--studio-frame-border)',
          boxShadow: '0 24px 64px -20px rgba(0,0,0,0.35), 0 4px 16px -4px rgba(0,0,0,0.16)',
          backgroundColor: rootBg,
        }}
      >
        {iosTopChromeH > 0 && (
          <div
            style={{
              height: iosTopChromeH,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingInline: 24,
              backgroundColor: rootBg,
              color: viewport.darkMode ? '#f4f4f5' : '#141414',
              fontSize: 13,
              fontWeight: 600,
              boxSizing: 'border-box',
            }}
          >
            <span>9:41</span>
            <div
              style={{
                width: 108,
                height: 28,
                borderRadius: 99,
                backgroundColor: '#000000',
              }}
            />
            <span style={{ fontSize: 11, letterSpacing: '0.02em', opacity: 0.85 }}>5G 100%</span>
          </div>
        )}
        {hasDesktopChrome && (
          <div
            style={{
              height: 32,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingInline: 12,
              backgroundColor: viewport.darkMode ? '#14151a' : '#f1f2f5',
              borderBottom: viewport.darkMode ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(0,0,0,0.08)',
              fontSize: 11,
              color: viewport.darkMode ? '#9a9da8' : '#5f6068',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 99, backgroundColor: '#ff5f57' }} />
              <span style={{ width: 10, height: 10, borderRadius: 99, backgroundColor: '#febc2e' }} />
              <span style={{ width: 10, height: 10, borderRadius: 99, backgroundColor: '#28c840' }} />
            </div>
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 10 }}>
              {Math.round(viewport.width)} × {Math.round(viewport.height)}
            </span>
            <div style={{ width: 40 }} />
          </div>
        )}

        {/* Rust-laid-out viewport surface */}
        <div
          ref={viewportElRef}
          data-testid="studio-viewport"
          onScroll={(e) => {
            if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
            if (e.currentTarget.scrollLeft !== 0) e.currentTarget.scrollLeft = 0;
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={(e) => {
            if (suppressClickRef.current) return;
            if (e.target === e.currentTarget) onSelectNode(null);
          }}
          style={{
            position: 'relative',
            width: viewport.width,
            height: viewport.height,
            backgroundColor: rootBg,
            overflow: 'hidden',
            overscrollBehavior: 'contain',
            touchAction: 'none',
            fontFamily: "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
            direction: viewport.rtl ? 'rtl' : 'ltr',
          }}
        >
          {paint.map((rec, idx) => {
            const isSelected = rec.nodeId === selectedNodeId;
            const isHovered = rec.nodeId === hoveredNodeId;
            const b = rec.bounds;
            const t = rec.transform;
            const isGeneral = Math.abs(t.b) > 1e-4 || Math.abs(t.c) > 1e-4 || t.a < 0 || t.d < 0;

            const bgCss = argbToCss(rec.bgArgb);
            const gradCss = gradientToCss(rec.gradient);
            const resolvedBgUrl = rec.bgImage
              ? resolveImageUrl(rec.bgImage.url, localAssets, sampleAssetsBaseUrl)
              : null;
            const backgroundImage = gradCss ? gradCss : resolvedBgUrl ? `url("${resolvedBgUrl}")` : undefined;

            const [bt, br, bb, bl] = rec.borderWidths;
            const [ct, cr, cb, cl] = rec.borderColors;
            const bStyle = borderStyleName(rec.borderStyle);
            const hasBorder = bt > 0 || br > 0 || bb > 0 || bl > 0;
            const clipPath = clipPathFromFrame(rec.clipRect, rec.worldBox);

            // Hidden SwiftUi sheets stay hidden unless previewed explicitly
            if (rec.content.kind === 'swiftUi') {
              const parsed = parseSwiftUiPayload(rec.content.payload);
              const sheetInfo = isHiddenSwiftUiSheet(parsed);
              if (sheetInfo.isSheet && !sheetInfo.isPresented) {
                return null;
              }
            }

            const boxStyle: CSSProperties = {
              position: 'absolute',
              left: isGeneral ? 0 : b.x,
              top: isGeneral ? 0 : b.y,
              width: b.w,
              height: b.h,
              boxSizing: 'border-box',
              transform: isGeneral ? `matrix(${t.a}, ${t.b}, ${t.c}, ${t.d}, ${t.tx}, ${t.ty})` : undefined,
              transformOrigin: isGeneral ? '0 0' : undefined,
              backgroundColor: bgCss,
              backgroundImage,
              backgroundClip: rec.backgroundClip === 1 ? 'padding-box' : 'border-box',
              borderRadius: `${rec.radius[0]}px ${rec.radius[1]}px ${rec.radius[2]}px ${rec.radius[3]}px`,
              borderTopWidth: hasBorder ? bt : 0,
              borderRightWidth: hasBorder ? br : 0,
              borderBottomWidth: hasBorder ? bb : 0,
              borderLeftWidth: hasBorder ? bl : 0,
              borderTopColor: bt > 0 ? argbToCss(ct) : 'transparent',
              borderRightColor: br > 0 ? argbToCss(cr) : 'transparent',
              borderBottomColor: bb > 0 ? argbToCss(cb) : 'transparent',
              borderLeftColor: bl > 0 ? argbToCss(cl) : 'transparent',
              borderStyle: hasBorder ? bStyle : 'none',
              opacity: rec.opacity,
              boxShadow: shadowToCss(rec.shadow),
              filter: rec.filterBlur > 0 ? `blur(${rec.filterBlur}px)` : undefined,
              backdropFilter: rec.backdropBlur > 0 ? `blur(${rec.backdropBlur}px)` : undefined,
              clipPath,
              overflow: rec.contentClip ? 'hidden' : 'visible',
              outline: wireframe
                ? '1px dashed rgba(180, 66, 28, 0.35)'
                : isHovered && !isSelected
                  ? '1.5px solid rgba(59, 130, 246, 0.85)'
                  : undefined,
              outlineOffset: -1,
              cursor: 'pointer',
              zIndex: idx + 1,
            };

            return (
              <div
                key={`${rec.nodeId}-${idx}`}
                data-node-id={rec.nodeId}
                data-tag={rec.tag}
                style={boxStyle}
                onMouseEnter={(e) => {
                  e.stopPropagation();
                  onHoverNode(rec.nodeId);
                }}
                onMouseLeave={(e) => {
                  e.stopPropagation();
                  if (hoveredNodeId === rec.nodeId) onHoverNode(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) return;
                  onSelectNode(rec.nodeId);
                }}
              >
                {rec.content.kind === 'text' &&
                  (rec.content.text ? (
                    <div
                      style={{
                        position: 'absolute',
                        top: rec.content.insets[0],
                        right: rec.content.insets[1],
                        bottom: rec.content.insets[2],
                        left: rec.content.insets[3],
                        color: argbToCss(rec.content.colorArgb),
                        fontSize: rec.content.fontSize,
                        fontWeight: rec.content.fontWeight,
                        fontStyle: rec.content.italic ? 'italic' : 'normal',
                        lineHeight:
                          rec.content.lineHeight > 0
                            ? `${rec.content.lineHeight}px`
                            : `${Math.ceil(rec.content.fontSize * 1.25)}px`,
                        letterSpacing: rec.content.letterSpacing ? `${rec.content.letterSpacing}px` : undefined,
                        textAlign: textAlignName(rec.content.textAlign),
                        textDecoration:
                          rec.content.textDecoration === 1
                            ? 'underline'
                            : rec.content.textDecoration === 2
                              ? 'line-through'
                              : undefined,
                        whiteSpace:
                          rec.content.whiteSpace === 1
                            ? 'nowrap'
                            : rec.content.whiteSpace === 2
                              ? 'pre'
                              : rec.content.whiteSpace === 3
                                ? 'pre-wrap'
                                : 'pre-line',
                        wordBreak: rec.content.wordBreak === 1 ? 'break-all' : 'normal',
                        overflowWrap: rec.content.overflowWrap >= 1 ? 'anywhere' : 'break-word',
                        overflow: rec.content.maxLines > 0 || rec.content.ellipsis ? 'hidden' : 'visible',
                        textOverflow: rec.content.ellipsis ? 'ellipsis' : undefined,
                        display: rec.content.maxLines > 1 ? '-webkit-box' : 'block',
                        WebkitLineClamp: rec.content.maxLines > 1 ? rec.content.maxLines : undefined,
                        WebkitBoxOrient: rec.content.maxLines > 1 ? 'vertical' : undefined,
                        pointerEvents: 'none',
                      }}
                    >
                      {rec.content.text}
                    </div>
                  ) : b.w >= 24 && b.h >= 12 ? (
                    <div
                      data-testid="studio-text-skeleton"
                      style={{
                        position: 'absolute',
                        top: Math.max(0, (b.h - Math.min(22, b.h)) / 2),
                        left: rec.content.insets[3],
                        width: '68%',
                        height: Math.min(22, b.h),
                        borderRadius: 6,
                        backgroundColor: viewport.darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(28,25,23,0.09)',
                        pointerEvents: 'none',
                      }}
                    />
                  ) : null)}

                {rec.content.kind === 'svg' && rec.content.xml && (
                  <div
                    style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
                    dangerouslySetInnerHTML={{
                      __html: sanitizeSvgMarkup(rec.content.xml, argbToCss(rec.content.colorArgb)),
                    }}
                  />
                )}

                {rec.content.kind === 'chart' && (
                  <ChartSparkline points={rec.content.points} colorArgb={rec.content.lineColorArgb} w={b.w} h={b.h} />
                )}

                {rec.content.kind === 'image' &&
                  (() => {
                    const resolved = resolveImageUrl(rec.content.src, localAssets, sampleAssetsBaseUrl);
                    if (resolved) {
                      return (
                        <img
                          src={resolved}
                          alt=""
                          draggable={false}
                          style={{
                            position: 'absolute',
                            top: rec.content.insets[0],
                            right: rec.content.insets[1],
                            bottom: rec.content.insets[2],
                            left: rec.content.insets[3],
                            width: Math.max(0, b.w - rec.content.insets[1] - rec.content.insets[3]),
                            height: Math.max(0, b.h - rec.content.insets[0] - rec.content.insets[2]),
                            objectFit: objectFitName(rec.content.objectFit),
                            objectPosition: `${(rec.content.posXPct * 100).toFixed(1)}% ${(rec.content.posYPct * 100).toFixed(1)}%`,
                            pointerEvents: 'none',
                          }}
                        />
                      );
                    }
                    return (
                      <div
                        data-testid={rec.content.src ? undefined : 'studio-image-skeleton'}
                        style={{
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          backgroundColor: viewport.darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(28,25,23,0.05)',
                          color: viewport.darkMode ? 'rgba(255,255,255,0.28)' : 'rgba(28,25,23,0.28)',
                          fontSize: 10,
                          padding: 6,
                          textAlign: 'center',
                        }}
                      >
                        <ImageIcon size={Math.min(24, Math.max(12, b.h * 0.25))} />
                        {rec.content.src && b.w >= 64 && b.h >= 40 && (
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              maxWidth: '100%',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {rec.content.src.split('/').pop()}
                          </span>
                        )}
                      </div>
                    );
                  })()}

                {rec.content.kind === 'control' &&
                  (() => {
                    const c = rec.content;
                    if (c.controlKind === 'toggle') {
                      return (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: 99,
                            backgroundColor: c.checked ? '#34c759' : viewport.darkMode ? '#3f3f46' : '#d4d4d8',
                            padding: 2,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: c.checked ? 'flex-end' : 'flex-start',
                          }}
                        >
                          <div
                            style={{
                              width: Math.max(12, b.h - 4),
                              height: Math.max(12, b.h - 4),
                              borderRadius: 99,
                              backgroundColor: '#ffffff',
                            }}
                          />
                        </div>
                      );
                    }
                    if (c.controlKind === 'progress' || c.controlKind === 'meter') {
                      const pct = c.max > c.min ? ((c.numericValue - c.min) / (c.max - c.min)) * 100 : 0;
                      return (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: 99,
                            overflow: 'hidden',
                            backgroundColor: viewport.darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.max(0, Math.min(100, pct))}%`,
                              height: '100%',
                              backgroundColor: '#b4421c',
                            }}
                          />
                        </div>
                      );
                    }
                    if (c.controlKind === 'spinner') {
                      return (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <div
                            className="animate-spin"
                            style={{
                              width: Math.min(20, b.w, b.h),
                              height: Math.min(20, b.w, b.h),
                              borderRadius: 99,
                              border: '2px solid currentColor',
                              borderTopColor: 'transparent',
                              color: argbToCss(c.colorArgb),
                            }}
                          />
                        </div>
                      );
                    }
                    // TextInput / Textarea / Select / default
                    const displayVal = c.value || c.placeholder;
                    const isPlaceholder = !c.value && Boolean(c.placeholder);
                    return (
                      <div
                        style={{
                          position: 'absolute',
                          top: c.insets[0],
                          right: c.insets[1],
                          bottom: c.insets[2],
                          left: c.insets[3],
                          display: 'flex',
                          alignItems: c.controlKind === 'textarea' ? 'flex-start' : 'center',
                          fontSize: c.fontSize,
                          fontWeight: c.fontWeight,
                          color: isPlaceholder
                            ? viewport.darkMode
                              ? 'rgba(255,255,255,0.38)'
                              : 'rgba(0,0,0,0.38)'
                            : argbToCss(c.colorArgb),
                          overflow: 'hidden',
                          whiteSpace: c.controlKind === 'textarea' ? 'pre-wrap' : 'nowrap',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {c.secure && c.value ? '•'.repeat(c.value.length) : displayVal}
                      </div>
                    );
                  })()}

                {rec.content.kind === 'header' && (
                  <NativeHeaderBar payload={rec.content.payload} darkMode={viewport.darkMode} safeTop={0} />
                )}

                {rec.content.kind === 'tabBar' && (
                  <NativeTabBarChrome payload={rec.content.payload} darkMode={viewport.darkMode} />
                )}

                {rec.content.kind === 'swiftUi' && (
                  <SwiftUiPreview payload={rec.content.payload} darkMode={viewport.darkMode} />
                )}

                {rec.content.kind === 'video' && (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: '#111114',
                      color: '#ffffff',
                    }}
                  >
                    <Play size={24} />
                  </div>
                )}

                {rec.content.kind === 'custom' && (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10,
                      fontFamily: 'ui-monospace, monospace',
                      color: viewport.darkMode ? '#a1a1aa' : '#52525b',
                      border: '1px dashed currentColor',
                    }}
                  >
                    Custom#{rec.content.typeId}
                  </div>
                )}
              </div>
            );
          })}

          {/* Optional preview of a hidden SwiftUI BottomSheet */}
          {previewSheetRecord && previewSheetRecord.content.kind === 'swiftUi' && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 9000,
                backgroundColor: 'rgba(0,0,0,0.45)',
                display: 'flex',
                alignItems: 'flex-end',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '90%',
                  borderTopLeftRadius: 20,
                  borderTopRightRadius: 20,
                  overflow: 'hidden',
                  boxShadow: '0 -12px 32px rgba(0,0,0,0.35)',
                }}
              >
                <SwiftUiPreview
                  payload={previewSheetRecord.content.payload}
                  darkMode={viewport.darkMode}
                  forceShowSheet
                />
              </div>
            </div>
          )}

          {/* Selected element inspection overlay (padding + border box + tag pill) */}
          {selectedTreeNode && !selectedTreeNode.computed.hidden && (
            <div
              style={{
                position: 'absolute',
                left: selectedTreeNode.worldFrame.x,
                top: selectedTreeNode.worldFrame.y,
                width: Math.max(2, selectedTreeNode.worldFrame.w),
                height: Math.max(2, selectedTreeNode.worldFrame.h),
                zIndex: 9500,
                pointerEvents: 'none',
                border: '1.5px solid #ff6b35',
                backgroundColor: 'rgba(255, 107, 53, 0.10)',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: selectedTreeNode.worldFrame.y > 24 ? -22 : 2,
                  left: 0,
                  padding: '2px 6px',
                  borderRadius: 4,
                  backgroundColor: '#b4421c',
                  color: '#ffffff',
                  fontSize: 10,
                  fontFamily: 'ui-monospace, monospace',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                }}
              >
                &lt;{selectedTreeNode.tag}&gt; {Math.round(selectedTreeNode.worldFrame.w)}×
                {Math.round(selectedTreeNode.worldFrame.h)}
              </div>
            </div>
          )}

          {/* Scrollbar indicators for root and nested scrollable containers */}
          {(scrollContainers ?? [])
            .filter((sc) => sc.maxScrollY > 2)
            .map((sc) => {
              const trackH = Math.max(24, sc.bounds.h - 12);
              const thumbH = Math.max(24, (sc.bounds.h / Math.max(sc.bounds.h, sc.contentH)) * trackH);
              const ratio = sc.maxScrollY > 0 ? sc.scrollY / sc.maxScrollY : 0;
              const thumbTop = sc.bounds.y + 6 + ratio * Math.max(0, trackH - thumbH);
              return (
                <div
                  key={`sb-${sc.nodeId}`}
                  style={{
                    position: 'absolute',
                    left: sc.bounds.x + sc.bounds.w - 6,
                    top: thumbTop,
                    width: 3.5,
                    height: thumbH,
                    borderRadius: 99,
                    backgroundColor: viewport.darkMode ? 'rgba(255,255,255,0.34)' : 'rgba(0,0,0,0.26)',
                    zIndex: 9600,
                    pointerEvents: 'none',
                  }}
                />
              );
            })}

          {/* Subtle center fold-hinge guide on iPhone Duo (Unfolded) */}
          {preset.id === 'iphone-duo-unfolded' && (
            <div
              data-testid="studio-duo-hinge"
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: '50%',
                transform: 'translateX(-50%)',
                width: wireframe ? 40 : 1,
                borderLeft: wireframe ? '1px dashed rgba(180,66,28,0.45)' : undefined,
                borderRight: wireframe ? '1px dashed rgba(180,66,28,0.45)' : undefined,
                background: wireframe
                  ? 'rgba(180,66,28,0.06)'
                  : viewport.darkMode
                    ? 'linear-gradient(180deg, rgba(255,255,255,0.08), rgba(255,255,255,0.16), rgba(255,255,255,0.08))'
                    : 'linear-gradient(180deg, rgba(0,0,0,0.06), rgba(0,0,0,0.12), rgba(0,0,0,0.06))',
                zIndex: 9550,
                pointerEvents: 'none',
              }}
            />
          )}

          {/* Optional iOS home bar indicator */}
          {hasIosChrome && viewport.safeInsets[2] >= 20 && (
            <div
              style={{
                position: 'absolute',
                bottom: 8,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 128,
                height: 4.5,
                borderRadius: 99,
                backgroundColor: viewport.darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.3)',
                zIndex: 9700,
                pointerEvents: 'none',
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
