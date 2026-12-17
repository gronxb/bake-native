'use client';

import { useMemo, useState } from 'react';
import {
  Binary,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  Layers,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { argbToCss, argbToHex, formatBytes, type BakedHeaderDto, type StudioSnapshot, type TreeNodeDto } from './types';
import {
  applyQueryStringToParams,
  classifyBakedParam,
  formatQueryStringFromParams,
  groupDetectedParams,
} from './params-model';
import { isHiddenSwiftUiSheet, parseSwiftUiPayload } from './swiftui-preview';

interface LeftPanelProps {
  snapshot: StudioSnapshot;
  selectedNodeId: number | null;
  hoveredNodeId: number | null;
  previewSwiftSheetId: number | null;
  paramValues: Record<string, string>;
  onSelectNode: (id: number | null) => void;
  onHoverNode: (id: number | null) => void;
  onToggleSwiftSheet: (nodeId: number) => void;
  onChangeParam: (key: string, value: string) => void;
  onResetParams?: () => void;
}

type LeftTab = 'tree' | 'binary' | 'css';

function tagColorClass(tag: string): string {
  if (tag === 'SwiftUi') return 'text-sky-600 dark:text-sky-400';
  if (tag === 'NativeHeader' || tag === 'NativeTabBar') return 'text-violet-600 dark:text-violet-400';
  if (tag === 'Text' || tag === 'p' || tag === 'span' || /^h[1-6]$/.test(tag)) {
    return 'text-emerald-600 dark:text-emerald-400';
  }
  if (tag === 'svg' || tag === 'Chart' || tag === 'Image' || tag === 'img') {
    return 'text-amber-600 dark:text-amber-400';
  }
  if (tag === 'button' || tag === 'Pressable' || tag === 'input' || tag === 'TextInput') {
    return 'text-rose-600 dark:text-rose-400';
  }
  return 'text-[#b4421c] dark:text-[#ff8956]';
}

function TreeRow({
  node,
  depth,
  query,
  selectedNodeId,
  hoveredNodeId,
  previewSwiftSheetId,
  collapsed,
  onToggleCollapse,
  onSelectNode,
  onHoverNode,
  onToggleSwiftSheet,
}: {
  node: TreeNodeDto;
  depth: number;
  query: string;
  selectedNodeId: number | null;
  hoveredNodeId: number | null;
  previewSwiftSheetId: number | null;
  collapsed: Set<number>;
  onToggleCollapse: (id: number) => void;
  onSelectNode: (id: number) => void;
  onHoverNode: (id: number | null) => void;
  onToggleSwiftSheet: (id: number) => void;
}) {
  const isSelected = node.id === selectedNodeId;
  const isHovered = node.id === hoveredNodeId;
  const isCollapsed = collapsed.has(node.id);
  const hasChildren = node.children.length > 0;

  const matchesSelf =
    !query ||
    node.tag.toLowerCase().includes(query) ||
    node.classes.some((c) => c.toLowerCase().includes(query)) ||
    (node.text?.toLowerCase().includes(query) ?? false) ||
    (node.customPayload?.toLowerCase().includes(query) ?? false);

  const subtreeMatches = (n: TreeNodeDto): boolean => {
    if (
      n.tag.toLowerCase().includes(query) ||
      n.classes.some((c) => c.toLowerCase().includes(query)) ||
      (n.text?.toLowerCase().includes(query) ?? false) ||
      (n.customPayload?.toLowerCase().includes(query) ?? false)
    ) {
      return true;
    }
    return n.children.some(subtreeMatches);
  };

  if (query && !matchesSelf && !node.children.some(subtreeMatches)) {
    return null;
  }

  const swiftSheet =
    node.tag === 'SwiftUi' && node.customPayload ? isHiddenSwiftUiSheet(parseSwiftUiPayload(node.customPayload)) : null;

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelectNode(node.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectNode(node.id);
          }
        }}
        onMouseEnter={() => onHoverNode(node.id)}
        onMouseLeave={() => {
          if (hoveredNodeId === node.id) onHoverNode(null);
        }}
        className={`group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors cursor-pointer ${
          isSelected
            ? 'bg-[#b4421c]/12 text-[var(--studio-text)] dark:bg-[#ff8956]/18'
            : isHovered
              ? 'bg-black/[0.04] dark:bg-white/[0.06]'
              : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
        } ${node.computed.hidden ? 'opacity-50' : ''}`}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
      >
        <button
          type="button"
          aria-label={isCollapsed ? 'Expand node' : 'Collapse node'}
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) onToggleCollapse(node.id);
          }}
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--studio-muted)] ${
            hasChildren ? 'hover:bg-black/5 dark:hover:bg-white/10' : 'invisible'
          }`}
        >
          {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </button>

        <span className={`font-mono font-semibold shrink-0 ${tagColorClass(node.tag)}`}>{node.tag}</span>

        {node.classes.length > 0 && (
          <span className="truncate font-mono text-[11px] text-[var(--studio-muted)]">
            .{node.classes.slice(0, 2).join('.')}
            {node.classes.length > 2 ? ` +${node.classes.length - 2}` : ''}
          </span>
        )}

        {node.text && (
          <span className="truncate text-[11px] text-[var(--studio-faint)]">
            &ldquo;{node.text.slice(0, 26)}
            {node.text.length > 26 ? '…' : ''}&rdquo;
          </span>
        )}

        {swiftSheet && swiftSheet.isSheet && !swiftSheet.isPresented && (
          <button
            type="button"
            title={previewSwiftSheetId === node.id ? 'Hide sheet preview' : `Preview sheet: ${swiftSheet.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSwiftSheet(node.id);
            }}
            className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
              previewSwiftSheetId === node.id
                ? 'bg-[#b4421c] text-white dark:bg-[#ff8956] dark:text-[#1c1715]'
                : 'bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-300'
            }`}
          >
            {previewSwiftSheetId === node.id ? <EyeOff size={10} /> : <Eye size={10} />}
            {swiftSheet.title}
          </button>
        )}

        {(!swiftSheet || !swiftSheet.isSheet || swiftSheet.isPresented) && (
          <span className="ml-auto shrink-0 font-mono text-[10px] text-[var(--studio-faint)] opacity-0 group-hover:opacity-100">
            {Math.round(node.frame.w)}×{Math.round(node.frame.h)}
          </span>
        )}
      </div>

      {hasChildren && !isCollapsed && (
        <div>
          {node.children.map((child) => (
            <TreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              query={query}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              previewSwiftSheetId={previewSwiftSheetId}
              collapsed={collapsed}
              onToggleCollapse={onToggleCollapse}
              onSelectNode={onSelectNode}
              onHoverNode={onHoverNode}
              onToggleSwiftSheet={onToggleSwiftSheet}
            />
          ))}
        </div>
      )}
    </>
  );
}

function BinarySectionMap({ header }: { header: BakedHeaderDto }) {
  const sections = [
    { label: 'Header', bytes: 80, color: '#6366f1' },
    { label: 'Nodes', bytes: header.nodeCount * 48, color: '#b4421c' },
    { label: 'Styles', bytes: header.styleCount * 12, color: '#d97706' },
    { label: 'Floats', bytes: header.floatCount * 4, color: '#10b981' },
    { label: 'Strings', bytes: header.stringsLen, color: '#0284c7' },
    { label: 'CSS', bytes: header.cssLen, color: '#8b5cf6' },
  ].filter((s) => s.bytes > 0);

  const total = Math.max(1, header.totalBytes);

  return (
    <div className="space-y-2.5">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
        {sections.map((s) => (
          <div
            key={s.label}
            title={`${s.label}: ${formatBytes(s.bytes)} (${((s.bytes / total) * 100).toFixed(1)}%)`}
            style={{
              width: `${Math.max(1.5, (s.bytes / total) * 100)}%`,
              backgroundColor: s.color,
            }}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        {sections.map((s) => (
          <div
            key={s.label}
            className="flex items-center justify-between rounded-md border border-[var(--studio-border)] px-2 py-1"
          >
            <span className="flex items-center gap-1.5 text-[var(--studio-muted)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
            <span className="font-mono font-medium text-[var(--studio-text)]">{formatBytes(s.bytes)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LeftStudioPanel({
  snapshot,
  selectedNodeId,
  hoveredNodeId,
  previewSwiftSheetId,
  paramValues,
  onSelectNode,
  onHoverNode,
  onToggleSwiftSheet,
  onChangeParam,
  onResetParams,
}: LeftPanelProps) {
  const [tab, setTab] = useState<LeftTab>('tree');
  const [treeQuery, setTreeQuery] = useState('');
  const [cssQuery, setCssQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const [copiedCss, setCopiedCss] = useState(false);

  const toggleCollapse = (id: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filteredCss = useMemo(() => {
    if (!cssQuery.trim()) return snapshot.css;
    const q = cssQuery.toLowerCase();
    return snapshot.css
      .split('\n')
      .filter((line) => line.toLowerCase().includes(q))
      .join('\n');
  }, [snapshot.css, cssQuery]);

  const header = snapshot.header;

  return (
    <aside className="flex h-full flex-col border-r border-[var(--studio-border)] bg-[var(--studio-surface)]">
      {/* Tab bar */}
      <div className="flex items-center gap-1 border-b border-[var(--studio-border)] px-2 py-1.5">
        <button
          type="button"
          onClick={() => setTab('tree')}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
            tab === 'tree'
              ? 'bg-[var(--studio-surface-2)] text-[var(--studio-text)] shadow-xs'
              : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
          }`}
        >
          <Layers size={13} />
          Tree
          <span className="rounded bg-black/5 px-1 font-mono text-[10px] dark:bg-white/10">
            {header?.nodeCount ?? 0}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab('binary')}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
            tab === 'binary'
              ? 'bg-[var(--studio-surface-2)] text-[var(--studio-text)] shadow-xs'
              : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
          }`}
        >
          <Binary size={13} />
          Binary
        </button>
        <button
          type="button"
          onClick={() => setTab('css')}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
            tab === 'css'
              ? 'bg-[var(--studio-surface-2)] text-[var(--studio-text)] shadow-xs'
              : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
          }`}
        >
          <Code2 size={13} />
          CSS
        </button>
      </div>

      {/* Tree Tab */}
      {tab === 'tree' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-[var(--studio-border)] p-2">
            <div className="relative">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--studio-faint)]"
              />
              <input
                type="text"
                value={treeQuery}
                onChange={(e) => setTreeQuery(e.target.value)}
                placeholder="Filter tags, classes, text..."
                className="w-full rounded-md border border-[var(--studio-border)] bg-[var(--studio-bg)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:border-[#b4421c] focus:outline-none dark:focus:border-[#ff8956]"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {snapshot.tree.length === 0 ? (
              <div className="p-4 text-center text-xs text-[var(--studio-muted)]">No nodes in snapshot.</div>
            ) : (
              snapshot.tree.map((node) => (
                <TreeRow
                  key={node.id}
                  node={node}
                  depth={0}
                  query={treeQuery.trim().toLowerCase()}
                  selectedNodeId={selectedNodeId}
                  hoveredNodeId={hoveredNodeId}
                  previewSwiftSheetId={previewSwiftSheetId}
                  collapsed={collapsed}
                  onToggleCollapse={toggleCollapse}
                  onSelectNode={onSelectNode}
                  onHoverNode={onHoverNode}
                  onToggleSwiftSheet={onToggleSwiftSheet}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* Binary Header & Params Tab */}
      {tab === 'binary' && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs">
          {header ? (
            <>
              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
                  Section Map ({formatBytes(header.totalBytes)})
                </h3>
                <BinarySectionMap header={header} />
              </div>

              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
                  Header (80 B)
                </h3>
                <dl className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)]">
                  {[
                    ['Style Schema', `v${header.styleSchema}`],
                    ['Kind Table', `v${header.kindTable}`],
                    ['Nodes', String(header.nodeCount)],
                    ['Style Rows', String(header.styleCount)],
                    ['Float Count', String(header.floatCount)],
                    ['Ref Viewport', `${Math.round(header.refWidth)} × ${Math.round(header.refHeight)}`],
                    ['HBC Identity', header.hbcIdentity],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                      <dt className="text-[var(--studio-muted)]">{k}</dt>
                      <dd className="truncate font-mono text-[11px] font-medium text-[var(--studio-text)]">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {header.detectedParams.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
                      Query &amp; Launch Params ({header.detectedParams.length})
                    </h3>
                    {onResetParams &&
                      Object.entries(paramValues).some(([k, v]) => {
                        const match = header.detectedParams.find((d) => d.key === k);
                        return match ? v !== match.fallback : v !== '';
                      }) && (
                        <button
                          type="button"
                          onClick={onResetParams}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-muted)] hover:bg-black/5 hover:text-[var(--studio-text)] dark:hover:bg-white/10"
                        >
                          <RotateCcw size={10} />
                          Reset
                        </button>
                      )}
                  </div>
                  <div className="space-y-2 rounded-lg border border-[var(--studio-border)] p-2.5">
                    <p className="text-[11px] text-[var(--studio-muted)]">
                      Edit baked query/route tokens live in Rust <code className="font-mono">bake-core</code>:
                    </p>
                    {header.detectedParams.map((p) => {
                      const info = classifyBakedParam(p);
                      const badgeCls =
                        info.group === 'query'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : info.group === 'route'
                            ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                            : 'bg-black/6 text-[var(--studio-muted)] dark:bg-white/10';
                      return (
                        <label key={p.key} className="block space-y-1">
                          <span className="flex items-center justify-between gap-1 font-mono text-[11px] text-[var(--studio-text)]">
                            <span className="flex items-center gap-1.5 truncate">
                              <span className={`rounded px-1 py-0.2 text-[9px] font-semibold uppercase ${badgeCls}`}>
                                {info.group}
                              </span>
                              <span className="truncate">{info.label}</span>
                            </span>
                            <span className="shrink-0 text-[10px] text-[var(--studio-faint)]">
                              fallback: {p.fallback || '""'}
                            </span>
                          </span>
                          <input
                            type="text"
                            value={p.key in paramValues ? paramValues[p.key] : p.fallback}
                            placeholder={p.fallback || 'value'}
                            onChange={(e) => onChangeParam(p.key, e.target.value)}
                            className="w-full rounded-md border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 py-1 text-xs text-[var(--studio-text)] focus:border-[#b4421c] focus:outline-none dark:focus:border-[#ff8956]"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-[var(--studio-muted)]">No `.baked` file loaded.</p>
          )}
        </div>
      )}

      {/* Embedded CSS Tab */}
      {tab === 'css' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-1.5 border-b border-[var(--studio-border)] p-2">
            <div className="relative flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--studio-faint)]"
              />
              <input
                type="text"
                value={cssQuery}
                onChange={(e) => setCssQuery(e.target.value)}
                placeholder="Search embedded CSS..."
                className="w-full rounded-md border border-[var(--studio-border)] bg-[var(--studio-bg)] py-1.5 pl-8 pr-2 text-xs text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:border-[#b4421c] focus:outline-none dark:focus:border-[#ff8956]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(snapshot.css);
                setCopiedCss(true);
                setTimeout(() => setCopiedCss(false), 1500);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--studio-border)] px-2 text-[11px] font-medium text-[var(--studio-muted)] hover:text-[var(--studio-text)]"
            >
              {copiedCss ? <Check size={12} /> : <Copy size={12} />}
              {copiedCss ? 'Copied' : formatBytes(snapshot.stats.cssBytes)}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-2.5">
            {snapshot.css ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[var(--studio-text)]">
                {filteredCss.slice(0, 60000)}
                {filteredCss.length > 60000 ? '\n\n/* … truncated for display; use Copy for full stylesheet … */' : ''}
              </pre>
            ) : (
              <div className="p-4 text-center text-xs text-[var(--studio-muted)]">
                This `.baked` snapshot has no embedded CSS section (uses inline styles or SwiftUI payloads).
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

function findNode(nodes: TreeNodeDto[], id: number | null): TreeNodeDto | null {
  if (id === null) return null;
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findNode(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function ColorSwatch({ argb }: { argb: number }) {
  const alpha = (argb >>> 24) & 0xff;
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
      <span
        className="inline-block h-3 w-3 rounded-[3px] border border-black/15 dark:border-white/20"
        style={{ backgroundColor: alpha === 0 ? 'transparent' : argbToCss(argb) }}
      />
      <span>{alpha === 0 ? 'transparent' : argbToHex(argb)}</span>
    </span>
  );
}

export function RightInspectorPanel({
  snapshot,
  selectedNodeId,
  previewSwiftSheetId,
  onToggleSwiftSheet,
}: {
  snapshot: StudioSnapshot;
  selectedNodeId: number | null;
  previewSwiftSheetId: number | null;
  onToggleSwiftSheet: (nodeId: number) => void;
}) {
  const node = useMemo(() => findNode(snapshot.tree, selectedNodeId), [snapshot.tree, selectedNodeId]);

  if (!node) {
    return (
      <aside className="flex h-full flex-col border-l border-[var(--studio-border)] bg-[var(--studio-surface)]">
        <div className="flex items-center gap-1.5 border-b border-[var(--studio-border)] px-3 py-2 text-xs font-semibold text-[var(--studio-text)]">
          <SlidersHorizontal size={13} />
          Inspector
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <FileCode2 size={24} className="text-[var(--studio-faint)]" />
          <p className="text-xs font-medium text-[var(--studio-text)]">Select any element</p>
          <p className="text-[11px] leading-relaxed text-[var(--studio-muted)]">
            Click a node on the preview stage or in the tree to inspect its Rust Taffy box model, computed CSS, inline
            StyleKeys, and payloads.
          </p>
        </div>
      </aside>
    );
  }

  const c = node.computed;
  const f = node.frame;
  const wf = node.worldFrame;
  const swiftSheet =
    node.tag === 'SwiftUi' && node.customPayload ? isHiddenSwiftUiSheet(parseSwiftUiPayload(node.customPayload)) : null;

  let formattedPayload = node.customPayload ?? '';
  if (formattedPayload && (formattedPayload.startsWith('{') || formattedPayload.startsWith('['))) {
    try {
      formattedPayload = JSON.stringify(JSON.parse(formattedPayload), null, 2);
    } catch {
      // keep raw
    }
  }

  return (
    <aside className="flex h-full flex-col border-l border-[var(--studio-border)] bg-[var(--studio-surface)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-border)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={`font-mono text-xs font-bold ${tagColorClass(node.tag)}`}>&lt;{node.tag}&gt;</span>
          <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] text-[var(--studio-muted)] dark:bg-white/10">
            {node.viewKind}
          </span>
        </div>
        <span className="font-mono text-[10px] text-[var(--studio-faint)]">#{node.id}</span>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs">
        {/* Classes & Handlers */}
        {(node.classes.length > 0 || node.handlers.length > 0) && (
          <div className="space-y-1.5">
            {node.classes.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {node.classes.map((cls, i) => (
                  <span
                    key={`${cls}-${i}`}
                    className="rounded border border-[var(--studio-border)] bg-[var(--studio-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--studio-text)]"
                  >
                    .{cls}
                  </span>
                ))}
              </div>
            )}
            {node.handlers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {node.handlers.map((h) => (
                  <span
                    key={h}
                    className="rounded bg-[#b4421c]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#b4421c] dark:bg-[#ff8956]/15 dark:text-[#ff8956]"
                  >
                    on:{h}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SwiftUI Sheet quick toggle */}
        {swiftSheet && swiftSheet.isSheet && !swiftSheet.isPresented && (
          <button
            type="button"
            onClick={() => onToggleSwiftSheet(node.id)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
          >
            {previewSwiftSheetId === node.id ? <EyeOff size={13} /> : <Eye size={13} />}
            {previewSwiftSheetId === node.id
              ? `Close "${swiftSheet.title}" Sheet`
              : `Preview "${swiftSheet.title}" Sheet`}
          </button>
        )}

        {/* Box Model Diagram */}
        <div>
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
            Taffy Box Model
          </h4>
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-center font-mono text-[10px]">
            <div className="mb-1 flex justify-between text-[9px] text-amber-700 dark:text-amber-400">
              <span>margin</span>
              <span>{Math.round(c.margin[0])}</span>
              <span />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-5 text-amber-700 dark:text-amber-400">{Math.round(c.margin[3])}</span>
              <div className="flex-1 rounded border border-emerald-500/35 bg-emerald-500/5 p-2">
                <div className="mb-1 flex justify-between text-[9px] text-emerald-700 dark:text-emerald-400">
                  <span>pad</span>
                  <span>{Math.round(c.padding[0])}</span>
                  <span />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-4 text-emerald-700 dark:text-emerald-400">{Math.round(c.padding[3])}</span>
                  <div className="flex-1 rounded border border-[#b4421c]/40 bg-[#b4421c]/10 px-2 py-2 font-semibold text-[var(--studio-text)] dark:border-[#ff8956]/40 dark:bg-[#ff8956]/12">
                    {Math.round(f.w * 10) / 10} × {Math.round(f.h * 10) / 10}
                  </div>
                  <span className="w-4 text-emerald-700 dark:text-emerald-400">{Math.round(c.padding[1])}</span>
                </div>
                <div className="mt-1 text-[9px] text-emerald-700 dark:text-emerald-400">{Math.round(c.padding[2])}</div>
              </div>
              <span className="w-5 text-amber-700 dark:text-amber-400">{Math.round(c.margin[1])}</span>
            </div>
            <div className="mt-1 text-[9px] text-amber-700 dark:text-amber-400">{Math.round(c.margin[2])}</div>
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[var(--studio-muted)]">
            <span>
              local: ({Math.round(f.x)}, {Math.round(f.y)})
            </span>
            <span>
              viewport: ({Math.round(wf.x)}, {Math.round(wf.y)})
            </span>
          </div>
        </div>

        {/* Computed Styles */}
        <div>
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
            Computed (bake-core)
          </h4>
          <dl className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)]">
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">display</dt>
              <dd className="font-mono text-[11px]">{c.display}</dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">position</dt>
              <dd className="font-mono text-[11px]">{c.position}</dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">flex-direction</dt>
              <dd className="font-mono text-[11px]">{c.flexDirection}</dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">background</dt>
              <dd>
                <ColorSwatch argb={c.bgArgb} />
              </dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">color</dt>
              <dd>
                <ColorSwatch argb={c.colorArgb} />
              </dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">font</dt>
              <dd className="font-mono text-[11px]">
                {c.fontSize}px / {c.fontWeight}
              </dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">radius</dt>
              <dd className="font-mono text-[11px]">{c.radius.map((r) => Math.round(r)).join(' ')}px</dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">overflow</dt>
              <dd className="font-mono text-[11px]">
                {c.overflowX} / {c.overflowY}
              </dd>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <dt className="text-[var(--studio-muted)]">opacity / z</dt>
              <dd className="font-mono text-[11px]">
                {c.opacity.toFixed(2)} / {c.zIndex}
              </dd>
            </div>
          </dl>
        </div>

        {/* Inline Specified Styles */}
        {node.inlineStyles.length > 0 && (
          <div>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
              Inline StyleKeys ({node.inlineStyles.length})
            </h4>
            <dl className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)]">
              {node.inlineStyles.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                  <dt className="font-mono text-[11px] text-[var(--studio-muted)]">{s.key}</dt>
                  <dd className="font-mono text-[11px] text-[var(--studio-text)]">{s.formatted}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {/* Text / Image / Payload */}
        {node.text && (
          <div>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
              Text Content
            </h4>
            <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] p-2 font-mono text-[11px] break-words">
              {node.text}
            </div>
          </div>
        )}

        {node.imageSrc && (
          <div>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
              Image Source
            </h4>
            <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] p-2 font-mono text-[11px] break-all">
              {node.imageSrc}
            </div>
          </div>
        )}

        {formattedPayload && (
          <div>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-muted)]">
              Custom Payload ({formatBytes(node.customPayload?.length ?? 0)})
            </h4>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-[var(--studio-border)] bg-[var(--studio-bg)] p-2 font-mono text-[10px] leading-relaxed">
              {formattedPayload.slice(0, 12000)}
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}

interface ParamsQueryBarProps {
  detectedParams: NonNullable<StudioSnapshot['header']>['detectedParams'];
  paramValues: Record<string, string>;
  fileName?: string;
  exampleQueries?: Array<{ label: string; params: Record<string, string> }>;
  onChangeParam: (key: string, value: string) => void;
  onReplaceParams: (next: Record<string, string>) => void;
  onClose?: () => void;
}

export function ParamsQueryBar({
  detectedParams,
  paramValues,
  fileName = 'frame.baked',
  exampleQueries,
  onChangeParam,
  onReplaceParams,
  onClose,
}: ParamsQueryBarProps) {
  const grouped = useMemo(() => groupDetectedParams(detectedParams), [detectedParams]);
  const derivedQuery = useMemo(
    () => formatQueryStringFromParams(detectedParams, paramValues),
    [detectedParams, paramValues],
  );
  const [queryDraft, setQueryDraft] = useState(derivedQuery);
  const [editingQuery, setEditingQuery] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [copiedCli, setCopiedCli] = useState(false);

  const customQueryEntries = useMemo(() => {
    const detectedKeys = new Set(detectedParams.map((d) => d.key));
    return Object.entries(paramValues).filter(([k, v]) => !detectedKeys.has(k) && v !== '');
  }, [detectedParams, paramValues]);

  const hasActiveOverrides = useMemo(() => {
    const fallbackByKey = new Map(detectedParams.map((d) => [d.key, d.fallback]));
    return Object.entries(paramValues).some(([k, v]) => {
      const fb = fallbackByKey.get(k);
      return fb !== undefined ? v !== fb : v !== '';
    });
  }, [detectedParams, paramValues]);

  const displayedQuery = editingQuery ? queryDraft : derivedQuery;

  const cliSnippet = useMemo(() => {
    const quoteArg = (arg: string) => `'${arg.replace(/'/g, "'\\''")}'`;
    const flags: string[] = [];
    for (const p of grouped.all) {
      const val = paramValues[p.rawKey] || p.fallback;
      if (val) flags.push(`--param ${quoteArg(`${p.label}=${val}`)}`);
    }
    for (const [k, v] of customQueryEntries) {
      const label = k.startsWith('search.') ? `?${k.slice(7)}` : k.startsWith('params.') ? `:${k.slice(7)}` : k;
      flags.push(`--param ${quoteArg(`${label}=${v}`)}`);
    }
    return `npx bake inspect baked ${fileName} --open${flags.length ? ` ${flags.join(' ')}` : ''}`;
  }, [grouped.all, paramValues, customQueryEntries, fileName]);

  const commitQueryString = (raw: string) => {
    const next = applyQueryStringToParams(raw, detectedParams, paramValues);
    onReplaceParams(next);
  };

  const handleAddCustom = () => {
    const clean = newKey.trim().replace(/^\?/, '');
    if (!clean) return;
    const targetKey = clean.startsWith('search.') || clean.startsWith('params.') ? clean : `search.${clean}`;
    onChangeParam(targetKey, newValue);
    setNewKey('');
    setNewValue('');
  };

  return (
    <div
      data-testid="studio-params-bar"
      className="space-y-1.5 border-b border-[var(--studio-border)] bg-[var(--studio-surface)]/95 px-3 py-2 text-xs"
    >
      {/* Top strip: what params this .baked requires + one-click presets + Copy CLI */}
      {(grouped.all.length > 0 || (exampleQueries && exampleQueries.length > 0)) && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {grouped.all.length > 0 && (
            <span className="text-[var(--studio-muted)]">
              Requires{' '}
              <span className="font-mono font-semibold text-[var(--studio-text)]">
                {grouped.all.map((p) => p.label).join(', ')}
              </span>
              <span className="hidden sm:inline"> — edit below, paste a query string, or pass via CLI</span>
            </span>
          )}
          {exampleQueries && exampleQueries.length > 0 && (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span className="text-[var(--studio-faint)]">Try:</span>
              {exampleQueries.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  data-testid={`studio-param-preset-${ex.label}`}
                  onClick={() => onReplaceParams({ ...ex.params })}
                  className="rounded-full border border-[#b4421c]/30 bg-[#b4421c]/8 px-2 py-0.5 font-mono text-[10px] font-medium text-[#b4421c] transition-colors hover:bg-[#b4421c]/15 dark:border-[#ff8956]/35 dark:bg-[#ff8956]/10 dark:text-[#ff8956] dark:hover:bg-[#ff8956]/20"
                >
                  {ex.label}
                </button>
              ))}
            </span>
          )}
          <button
            type="button"
            title={cliSnippet}
            onClick={() => {
              void navigator.clipboard?.writeText(cliSnippet);
              setCopiedCli(true);
              setTimeout(() => setCopiedCli(false), 1500);
            }}
            className="ml-auto inline-flex items-center gap-1 rounded border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--studio-muted)] hover:text-[var(--studio-text)]"
          >
            {copiedCli ? <Check size={10} /> : <Copy size={10} />}
            <span>{copiedCli ? 'Copied CLI' : 'Copy CLI'}</span>
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--studio-muted)]">
          <SlidersHorizontal size={12} className="text-[#b4421c] dark:text-[#ff8956]" />
          Query &amp; Params
        </span>

        {/* Pasteable / editable ?key=value query string */}
        <div className="flex min-w-[200px] max-w-[360px] flex-1 items-center gap-1">
          <input
            type="text"
            data-testid="studio-query-string-input"
            value={displayedQuery}
            placeholder={
              grouped.query.length > 0
                ? `?${grouped.query.map((p) => `${p.name}=${p.fallback || (p.name.includes('image') ? 'https://picsum.photos/seed/bake-pack/800/600' : 'value')}`).join('&')}`
                : '?title=Alpine+Canvas+Pack&image=https://picsum.photos/seed/bake-pack/800/600'
            }
            onFocus={() => {
              setQueryDraft(derivedQuery);
              setEditingQuery(true);
            }}
            onChange={(e) => {
              setQueryDraft(e.target.value);
              commitQueryString(e.target.value);
            }}
            onBlur={() => setEditingQuery(false)}
            className="h-7 w-full rounded-md border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2 font-mono text-[11px] text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:border-[#b4421c] focus:outline-none dark:focus:border-[#ff8956]"
          />
        </div>

        {/* Detected param fields (query, route, plain) */}
        {grouped.all.map((p) => {
          const badgeCls =
            p.group === 'query'
              ? 'text-sky-700 dark:text-sky-300'
              : p.group === 'route'
                ? 'text-violet-700 dark:text-violet-300'
                : 'text-[var(--studio-muted)]';
          return (
            <label
              key={p.rawKey}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--studio-border)] bg-[var(--studio-bg)] px-2"
            >
              <span className={`font-mono text-[11px] font-semibold ${badgeCls}`} title={p.rawKey}>
                {p.label}
              </span>
              <input
                type="text"
                data-testid={`studio-param-${p.rawKey}`}
                value={p.rawKey in paramValues ? paramValues[p.rawKey] : p.fallback}
                placeholder={p.fallback || (/image|img|url|photo/i.test(p.name) ? 'https://...' : 'text value')}
                onChange={(e) => onChangeParam(p.rawKey, e.target.value)}
                className={`${/image|img|url|photo/i.test(p.name) ? 'w-56' : 'w-28'} bg-transparent font-mono text-[11px] text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:outline-none`}
              />
            </label>
          );
        })}

        {/* User-added custom query params */}
        {customQueryEntries.map(([k, v]) => {
          const label = k.startsWith('search.') ? `?${k.slice(7)}` : k.startsWith('params.') ? `:${k.slice(7)}` : k;
          return (
            <span
              key={k}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/8 px-2 font-mono text-[11px]"
            >
              <span className="font-semibold text-sky-700 dark:text-sky-300">{label}=</span>
              <input
                type="text"
                value={v}
                onChange={(e) => onChangeParam(k, e.target.value)}
                className="w-20 bg-transparent text-[var(--studio-text)] focus:outline-none"
              />
              <button
                type="button"
                aria-label={`Remove ${label}`}
                onClick={() => onChangeParam(k, '')}
                className="text-[var(--studio-faint)] hover:text-[var(--studio-text)]"
              >
                <X size={11} />
              </button>
            </span>
          );
        })}

        {/* Quick add custom query param */}
        <div className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-[var(--studio-border)] bg-[var(--studio-bg)] px-1.5">
          <input
            type="text"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddCustom();
            }}
            placeholder="?key"
            className="w-16 bg-transparent font-mono text-[11px] text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:outline-none"
          />
          <span className="text-[var(--studio-faint)]">=</span>
          <input
            type="text"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddCustom();
            }}
            placeholder="val"
            className="w-16 bg-transparent font-mono text-[11px] text-[var(--studio-text)] placeholder:text-[var(--studio-faint)] focus:outline-none"
          />
          <button
            type="button"
            title="Add query parameter"
            onClick={handleAddCustom}
            disabled={!newKey.trim()}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--studio-muted)] hover:bg-black/5 hover:text-[var(--studio-text)] disabled:opacity-40 dark:hover:bg-white/10"
          >
            <Plus size={12} />
          </button>
        </div>

        <div className="ml-auto flex items-center gap-1">
          {hasActiveOverrides && (
            <button
              type="button"
              onClick={() => onReplaceParams({})}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--studio-border)] px-2 text-[11px] font-medium text-[var(--studio-muted)] hover:text-[var(--studio-text)]"
            >
              <RotateCcw size={11} />
              Reset
            </button>
          )}
          {onClose && detectedParams.length === 0 && !hasActiveOverrides && (
            <button
              type="button"
              aria-label="Hide params bar"
              onClick={onClose}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-black/5 hover:text-[var(--studio-text)] dark:hover:bg-white/10"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
