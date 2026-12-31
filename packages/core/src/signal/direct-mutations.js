// Direct renderer updates share the same records and dirty state as a full commit.
import { STYLE_KEY, TAG_ID, CUSTOM_TYPE, UNIT_POINT, UNIT_AUTO } from './style-keys.js';
import { encodeColorEntry } from './style-color.js';
import { resolveImageUrl, SIMPLE_STYLE_TAGS } from './properties.js';
import { NO_DIRECT } from '../direct-style.js';
import { noticeSvgText } from './svg-text-notice.js';

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

function diffChartOnlyProps(a, b) {
  let n = 0;
  for (const key in b) {
    if (key === 'children') continue;
    n++;
    if (a[key] === b[key]) continue;
    if (key !== 'points' && key !== 'lineColor') return false;
  }
  for (const key in a) if (key !== 'children') n--;
  return n === 0;
}

export function createDirectMutations({
  bn,
  nodes,
  scheduler,
  applySimpleStyleDirect,
  isLeafTextContainer,
  syncParentLeafText,
  subtrees,
}) {
  const { markDirty, hasPendingChanges } = scheduler;
  const translations = new WeakMap();

  function tryTranslate(command) {
    const previous = translations.get(command.props);
    const rec = nodes.get(command.id);
    const style = command.props.style;
    if (!rec?.handle || rec.props !== previous || rec.translationBinding?.last !== style) return false;
    rec.translationBinding = null;
    const f = style.transform?.$$bakeTransform;
    if (f?.length !== 3 || f[0] !== 1 || !Number.isFinite(f[1]) || !Number.isFinite(f[2])) return false;
    if (!bn.tryStyleTranslate(rec.handle, f[1], f[2])) return false;
    rec.props = command.props;
    rec.lastStyleRef = style;
    rec.styleMap.get(STYLE_KEY.translateX).value = f[1];
    rec.styleMap.get(STYLE_KEY.translateY).value = f[2];
    return true;
  }

  function createHostMutations(allowImmediateStyle = true) {
    const mutations = {
      commitTextUpdate(id, text, record) {
        let rec = record.hostState;
        if (!rec || rec.destroyed || rec.id !== id) rec = record.hostState = nodes.get(id) ?? null;
        if (!rec || rec.destroyed) return 0;
        if (rec.textValue === text) return 2;
        const p = rec.parent;
        if (!p) {
          if (!rec.handle) return 0;
          rec.textValue = text;
          bn.text(rec.handle, text);
          markDirty();
          return 1;
        }
        if (rec.subtreeRoot) return 0;
        if (p.wasCollapsedText && p.children.length === 1 && p.handle) {
          rec.textValue = text;
          bn.text(p.handle, text);
          markDirty();
          return 1;
        }
        if (p.handle && isLeafTextContainer(p)) {
          rec.textValue = text;
          syncParentLeafText(p);
          markDirty();
          return 1;
        }
        return 0;
      },
      commitPropUpdate(id, type, name, value, nextProps, record) {
        let rec = record.hostState;
        if (!rec || rec.destroyed || rec.id !== id) rec = record.hostState = nodes.get(id) ?? null;
        const h = rec?.handle;
        if (!h || rec.destroyed) return 0;
        if (rec.portalHost || rec.parent?.portalHost) return 0;
        if (name === 'style') {
          const status = applySimpleStyleDirect(rec, type, value);
          if (status !== 0) rec.props = nextProps;
          if (status === 1) markDirty();
          return status;
        }
        if (name === 'class' || name === 'className') {
          if (subtrees.isRoot(rec)) return 0;
          const cls = nextProps.className ?? nextProps.class ?? '';
          const clsStr = typeof cls === 'string' ? cls : '';
          rec.props = nextProps;
          if (clsStr === rec.lastClass) return 2;
          bn.className(h, clsStr);
          rec.lastClass = clsStr;
          markDirty();
          return 1;
        }
        if (name === 'src' && rec.kind === TAG_ID.Image) {
          const imgSrc = resolveImageUrl(nextProps);
          if (imgSrc === null) return 0;
          rec.props = nextProps;
          if (imgSrc === rec.lastImageSrc) return 2;
          if (IS_DEV) noticeSvgText(rec, imgSrc);
          bn.image(h, imgSrc);
          rec.lastImageSrc = imgSrc;
          markDirty();
          return 1;
        }
        if (rec.customTypeId === CUSTOM_TYPE.Chart) {
          if (name === 'points') {
            if (typeof bn.chart !== 'function' || value == null) return 0;
            if (value === rec.lastChartPts) {
              rec.props = nextProps;
              return 2;
            }
            const pts =
              value instanceof Float32Array
                ? value
                : Array.isArray(value) || ArrayBuffer.isView(value)
                  ? new Float32Array(value)
                  : null;
            if (!pts) return 0;
            bn.chart(h, pts);
            rec.lastChartPts = value;
            rec.props = nextProps;
            markDirty();
            return 1;
          }
          if (name === 'lineColor') {
            if (value == null) return 0;
            if (value === rec.lastLineColor) {
              rec.props = nextProps;
              return 2;
            }
            rec.lastLineColor = value;
            const entry = encodeColorEntry(value, UNIT_POINT, UNIT_AUTO) ?? { value: 0, unit: UNIT_POINT };
            bn.style(h, STYLE_KEY.lineColor, entry.value, entry.unit);
            if (rec.styleMap) rec.styleMap.set(STYLE_KEY.lineColor, entry);
            rec.props = nextProps;
            markDirty();
            return 1;
          }
        }
        return 0;
      },
      resetAfterCommit: scheduler.resetAfterCommit,
    };
    if (allowImmediateStyle && typeof bn.tryStyleTranslate === 'function') {
      mutations.prepareStyleEntry = (id, source, key, value) => {
        if (hasPendingChanges() || key !== 'transform') return null;
        const f = value && typeof value === 'object' ? value.$$bakeTransform : null;
        if (f?.length !== 3 || f[0] !== 1 || !Number.isFinite(f[1]) || !Number.isFinite(f[2])) return null;
        let cache = source.hostState;
        if (cache !== undefined && cache !== null) {
          const rec = cache.rec;
          if (
            cache.nodes === nodes &&
            !rec.destroyed &&
            rec.id === id &&
            rec.handle &&
            (rec.lastStyleRef === source.last || rec.lastStyleRef === cache) &&
            rec.styleMap === cache.styleMap
          ) {
            return cache;
          }
          source.hostState = null;
        }
        const srcStyle = source.style;
        if (srcStyle[NO_DIRECT] === true || 'translateX' in srcStyle || 'translateY' in srcStyle) return null;
        const rec = nodes.get(id);
        if (!rec || rec.destroyed || !rec.handle || rec.kind === TAG_ID.Svg || rec.lastStyleRef !== source.last) {
          return null;
        }
        const txEntry = rec.styleMap?.get(STYLE_KEY.translateX);
        const tyEntry = rec.styleMap?.get(STYLE_KEY.translateY);
        if (!txEntry || !tyEntry) return null;
        cache = { nodes, rec, styleMap: rec.styleMap, txEntry, tyEntry };
        source.hostState = cache;
        return cache;
      };
      mutations.commitStyleEntry = (cache, _key, value) => {
        const f = value.$$bakeTransform;
        if (!bn.tryStyleTranslate(cache.rec.handle, f[1], f[2])) return false;
        cache.txEntry.value = f[1];
        cache.tyEntry.value = f[2];
        cache.rec.lastStyleRef = cache;
        return true;
      };
    }
    return mutations;
  }

  return {
    tryTranslate,
    hasTranslation: (props) => translations.has(props),
    api: {
      // Observe the notification, then apply only the update Octane actually commits.
      trackStyleBinding(source, id) {
        const rec = nodes.get(id);
        if (rec) {
          rec.translationBinding =
            rec.lastStyleRef === source.last &&
            !rec.subtreeRoot &&
            rec.kind !== TAG_ID.Svg &&
            source.style[NO_DIRECT] !== true &&
            source.keys.length === 1 &&
            source.keys[0] === 'transform' &&
            rec.styleMap?.has(STYLE_KEY.translateX) &&
            rec.styleMap.has(STYLE_KEY.translateY)
              ? source
              : null;
        }
        return false;
      },
      classifyTranslation(previous, next) {
        if (typeof bn.tryStyleTranslate !== 'function') return;
        const style = previous.style;
        const old = style?.transform?.$$bakeTransform;
        if (old?.length === 3 && old[0] === 1 && !('translateX' in style) && !('translateY' in style)) {
          translations.set(next, previous);
        }
      },
      createHostMutations,
      hostMutations: createHostMutations(),
      tryUpdateDirect(rec, type, previous, next, onlyStyle, attrs) {
        const h = rec?.handle;
        if (!h || rec.destroyed) return false;
        if (rec.portalHost || rec.parent?.portalHost) return false;
        if (onlyStyle && SIMPLE_STYLE_TAGS.has(type)) {
          const rawStyle = next.style;
          if (attrs.style === rawStyle) return true;
          if (applySimpleStyleDirect(rec, type, rawStyle) === 0) return false;
          attrs.style = rawStyle;
          if (rec.props !== attrs) rec.props = attrs;
          return true;
        }
        if (
          rec.customTypeId === CUSTOM_TYPE.Chart &&
          typeof bn.chart === 'function' &&
          next.points != null &&
          diffChartOnlyProps(previous, next)
        ) {
          if (next.lineColor !== rec.lastLineColor) {
            if (next.lineColor == null) return false;
            rec.lastLineColor = next.lineColor;
            const entry = encodeColorEntry(next.lineColor, UNIT_POINT, UNIT_AUTO) ?? { value: 0, unit: UNIT_POINT };
            bn.style(h, STYLE_KEY.lineColor, entry.value, entry.unit);
            if (rec.styleMap) rec.styleMap.set(STYLE_KEY.lineColor, entry);
          }
          if (next.points !== rec.lastChartPts) {
            const pts =
              next.points instanceof Float32Array
                ? next.points
                : Array.isArray(next.points) || ArrayBuffer.isView(next.points)
                  ? new Float32Array(next.points)
                  : null;
            if (!pts) return false;
            bn.chart(h, pts);
            rec.lastChartPts = next.points;
          }
          attrs.points = next.points;
          attrs.lineColor = next.lineColor;
          if (rec.props !== attrs) rec.props = attrs;
          return true;
        }
        return false;
      },
    },
  };
}
