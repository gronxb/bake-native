// Imperative element operations use the live node store and schedule their own commits.
import { composeBakeTransformMatrix, parseCssInlineString } from './style-values.js';
import { isValueControl, isCheckableRec } from './input-props.js';
import { createGeometryReader } from './geometry.js';

export function createElementCommands({ bn, nodes, byKey, rootRec, scheduleDirectCommit }) {
  const geometry = createGeometryReader({ bn, nodes, byKey, rootRec });
  const keyedSheets = new Set();
  return {
    getHandle(id) {
      return nodes.get(id)?.handle ?? null;
    },
    keyForId(id) {
      const rec = nodes.get(id);
      return rec && rec.key ? rec.key : id;
    },
    // `key` names the sheet: a host that keeps stylesheets by key replaces the one it has under
    // that key (empty CSS: drops it). A sheet with no key is only ever added.
    addStylesheet(css, key) {
      if (typeof bn.stylesheet !== 'function') return;
      if (key !== undefined) {
        if (css || keyedSheets.has(key)) bn.stylesheet(String(css ?? ''), String(key));
        if (css) keyedSheets.add(key);
        else keyedSheets.delete(key);
      } else if (css) bn.stylesheet(String(css));
    },
    setTransformDirect(id, transformVal) {
      const rec = nodes.get(id);
      const h = rec?.handle;
      if (!h) return false;
      if (transformVal && typeof transformVal === 'object' && transformVal._pure === 1) {
        if (typeof bn.translate === 'function') {
          const applied = bn.translate(h, transformVal._tx, transformVal._ty);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, 1, 0, 0, 1, transformVal._tx, transformVal._ty);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        return false;
      }
      const f = transformVal && typeof transformVal === 'object' ? transformVal.$$bakeTransform : null;
      if (Array.isArray(f) && f.length === 3 && f[0] === 1) {
        if (typeof bn.translate === 'function') {
          const applied = bn.translate(h, f[1], f[2]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, 1, 0, 0, 1, f[1], f[2]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        return false;
      }
      const mat = composeBakeTransformMatrix(transformVal);
      if (mat) {
        if (mat[0] === 1 && mat[1] === 0 && mat[2] === 0 && mat[3] === 1 && typeof bn.translate === 'function') {
          const applied = bn.translate(h, mat[4], mat[5]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
        if (typeof bn.transform === 'function') {
          const applied = bn.transform(h, mat[0], mat[1], mat[2], mat[3], mat[4], mat[5]);
          if (applied !== true) scheduleDirectCommit();
          return true;
        }
      }
      return false;
    },
    setOpacityDirect(id, opacity) {
      const rec = nodes.get(id);
      if (!rec?.handle || typeof bn.opacity !== 'function') return false;
      bn.opacity(rec.handle, opacity);
      scheduleDirectCommit();
      return true;
    },
    getControlValue(id) {
      const rec = nodes.get(id);
      if (!rec || !isValueControl(rec)) return undefined;
      if (isCheckableRec(rec)) {
        return String(rec.props?.value ?? 'on');
      }
      if (rec.lastValue !== undefined) return rec.lastValue;
      if (rec.props?.value !== undefined) return String(rec.props.value);
      if (rec.props?.text !== undefined) return String(rec.props.text);
      if (rec.props?.defaultValue !== undefined) return String(rec.props.defaultValue);
      return '';
    },
    setControlValue(id, value) {
      const rec = nodes.get(id);
      if (!rec || rec.destroyed || !isValueControl(rec)) return false;
      const str = value == null ? '' : String(value);
      rec.lastValue = str;
      rec.controlValue = str;
      if (rec.handle && typeof bn.attr === 'function') {
        bn.attr(rec.handle, 'value', str);
        if (rec.attrs?.has('value')) rec.attrs.set('value', str);
      }
      scheduleDirectCommit();
      return true;
    },
    getRect: geometry.getRect,
    measureInWindow: geometry.measureInWindow,
    getOffsetMetrics: geometry.getOffsetMetrics,
    getScrollSize: geometry.getScrollSize,
    getScrollOffset: geometry.getScrollOffset,
    readElementGeometry: geometry.readElementGeometry,
    getComputedStyle(id, prop) {
      const rec = nodes.get(id);
      if (!rec) return '';
      const p = String(prop || '');
      if (rec.handle && typeof bn.computedStyle === 'function') {
        const nativeVal = bn.computedStyle(rec.handle, p);
        if (nativeVal !== undefined && nativeVal !== null && nativeVal !== '') return String(nativeVal);
      }
      const rawStyle = rec.props?.style;
      let styleObj = null;
      if (typeof rawStyle === 'string') styleObj = parseCssInlineString(rawStyle);
      else if (rawStyle && typeof rawStyle === 'object') {
        styleObj = Array.isArray(rawStyle)
          ? Object.assign({}, ...rawStyle.filter((x) => x && typeof x === 'object'))
          : rawStyle;
      }
      if (styleObj) {
        if (p in styleObj && styleObj[p] != null) return String(styleObj[p]);
        const kebab = p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        if (kebab in styleObj && styleObj[kebab] != null) return String(styleObj[kebab]);
        const camel = p.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (camel in styleObj && styleObj[camel] != null) return String(styleObj[camel]);
      }
      if (p === 'position') return 'relative';
      if (p === 'display') return 'flex';
      if (p === 'overflow' || p === 'overflowX' || p === 'overflowY' || p === 'overflow-x' || p === 'overflow-y')
        return 'visible';
      if (p === 'boxSizing' || p === 'box-sizing') return 'border-box';
      if (p === 'direction') return 'ltr';
      if (p === 'transform') return 'none';
      if (p === 'visibility') return 'visible';
      if (p === 'opacity') return '1';
      return '';
    },
    scrollTo(id, x, y, animated = false) {
      const rec = nodes.get(id);
      if (rec) {
        rec.scrollLeft = Number(x) || 0;
        rec.scrollTop = Number(y) || 0;
      }
      if (rec?.handle && typeof bn.scrollTo === 'function') {
        // `true`: other changes wait for a commit, and the scroll waits with them.
        if (bn.scrollTo(rec.handle, x, y, !!animated) === true) scheduleDirectCommit();
      }
    },
    scrollIntoView(id, arg) {
      const rec = nodes.get(id);
      if (!rec) return;
      let block = 'start';
      let inline = 'nearest';
      let smooth = false;
      if (arg === false) {
        block = 'end';
      } else if (arg && typeof arg === 'object') {
        if (arg.block) block = arg.block;
        if (arg.inline) inline = arg.inline;
        smooth = arg.behavior === 'smooth';
      }
      // `inline` names an edge of the element, whose own direction says which one (CSSOM View §6.1).
      if (this.getComputedStyle(id, 'direction') === 'rtl') inline = { start: 'end', end: 'start' }[inline] ?? inline;
      const parseLen = (val, basis) => {
        if (!val || val === 'auto' || val === 'none') return 0;
        const s = String(val).trim();
        const calc = /^calc\(\s*([+-]?[\d.]+)%\s*([+-])\s*([+-]?[\d.]+)px\s*\)$/i.exec(s);
        if (calc) {
          const pct = (parseFloat(calc[1]) / 100) * basis;
          const px = parseFloat(calc[3]) * (calc[2] === '-' ? -1 : 1);
          return pct + px;
        }
        if (s.endsWith('%')) return (parseFloat(s) / 100) * basis;
        const n = parseFloat(s);
        return Number.isFinite(n) ? n : 0;
      };
      const alignAxis = (tStart, tEnd, vStart, vEnd, mode) => {
        if (mode === 'start') return tStart - vStart;
        if (mode === 'end') return tEnd - vEnd;
        if (mode === 'center') return (tStart + tEnd) / 2 - (vStart + vEnd) / 2;
        if (tStart < vStart && tEnd > vEnd) return 0;
        if (tStart >= vStart && tEnd <= vEnd) return 0;
        // The edge that comes into view first, unless the whole target fits.
        const fits = tEnd - tStart <= vEnd - vStart;
        return tStart < vStart === fits ? tStart - vStart : tEnd - vEnd;
      };
      const tr = this.getRect(id);
      let tTop = tr.y - parseLen(this.getComputedStyle(id, 'scroll-margin-top'), 0);
      let tBottom = tr.y + tr.height + parseLen(this.getComputedStyle(id, 'scroll-margin-bottom'), 0);
      let tLeft = tr.x - parseLen(this.getComputedStyle(id, 'scroll-margin-left'), 0);
      let tRight = tr.x + tr.width + parseLen(this.getComputedStyle(id, 'scroll-margin-right'), 0);

      let anc = rec.parent;
      while (anc) {
        const oy = this.getComputedStyle(anc.id, 'overflow-y');
        const ox = this.getComputedStyle(anc.id, 'overflow-x');
        const canY = oy === 'auto' || oy === 'scroll';
        const canX = ox === 'auto' || ox === 'scroll';
        if (canY || canX) {
          const ar = this.getRect(anc.id);
          // The content shows inside the border, and the scroll size counts from there (CSSOM View §6).
          const border = (side) => parseLen(this.getComputedStyle(anc.id, `border-${side}-width`), 0);
          const left = ar.x + border('left');
          const top = ar.y + border('top');
          const clientWidth = ar.x + ar.width - border('right') - left;
          const clientHeight = ar.y + ar.height - border('bottom') - top;
          const as = this.getScrollSize(anc.id);
          const ao = this.getScrollOffset(anc.id, as);
          const maxY = Math.max(0, as.height - clientHeight);
          const maxX = Math.max(0, as.width - clientWidth);
          // The far end of `scrollLeft` when the content starts at its right end, from the core.
          const minX = as.left ?? 0;
          const pt = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-top'), clientHeight);
          const pb = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-bottom'), clientHeight);
          const pl = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-left'), clientWidth);
          const pr = parseLen(this.getComputedStyle(anc.id, 'scroll-padding-right'), clientWidth);
          const dy = canY && maxY > 0 ? alignAxis(tTop, tBottom, top + pt, top + clientHeight - pb, block) : 0;
          const dx = canX && maxX > 0 ? alignAxis(tLeft, tRight, left + pl, left + clientWidth - pr, inline) : 0;
          const nextY = Math.max(0, Math.min(maxY, ao.y + dy));
          const nextX = Math.max(minX, Math.min(minX < 0 ? 0 : maxX, ao.x + dx));
          const appliedDy = nextY - ao.y;
          const appliedDx = nextX - ao.x;
          if (appliedDy !== 0 || appliedDx !== 0) {
            this.scrollTo(anc.id, nextX, nextY, smooth);
            tTop -= appliedDy;
            tBottom -= appliedDy;
            tLeft -= appliedDx;
            tRight -= appliedDx;
          }
        }
        anc = anc.parent;
      }
    },
  };
}
