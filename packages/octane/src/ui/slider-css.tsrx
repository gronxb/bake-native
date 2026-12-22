import { Box, SliderTrack } from './bindings.tsrx';
import { viewRefCallback } from '@bake-native/core/host';
import { useRef } from 'octane';
import { sliderKeyValue, snap } from './slider-values.js';

// @bake-native/octane/ui's Slider on web and Windows (ui/slider.tsrx picks it): a CSS track and thumb
// driven by pointer events and by the keys of a range input (slider-values.js). A module of its
// own, free of side effects at build (build.ts PURE_MODULES), so bundles for targets without raw
// pointer input do not contain it.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A slider from `min` (0) to `max` (1) in `step`s (any value when absent). Controlled: `value` + `onValueChange(value)`. */
export function CssSlider(props) @{
  const min = props.min ?? 0;
  const max = props.max ?? 1;
  const value = clamp(props.value ?? min, min, max);
  const frac = max > min ? (value - min) / (max - min) : 0;
  // Window-space track bounds measured via ref.measureInWindow on press (same coordinate space as
  // event.clientX across page, offset roots, scroll offsets, and hoisted modals).
  const trackRef = useRef(null);
  const trackRefCb = useRef(null);
  if (!trackRefCb.current) trackRefCb.current = viewRefCallback(trackRef);
  const box = useRef({ x: 0, width: 0 });
  const measure = (e) => {
    let measured = false;
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (width > 0) {
        box.current = { x, width };
        measured = true;
      }
    });
    if (!measured) {
      const r = e.currentTarget?.getBoundingClientRect?.();
      if (r && r.width > 0) box.current = { x: r.left, width: r.width };
    }
  };
  const at = (e, refresh) => {
    if (refresh || !(box.current.width > 0)) measure(e);
    const { x, width } = box.current;
    if (!(width > 0)) return;
    const pointerX = typeof e.clientX === 'number' ? e.clientX : e.pageX;
    const next = snap(min + ((pointerX - x) / width) * (max - min), min, max, props.step);
    if (next !== value) props.onValueChange?.(next);
  };
  <SliderTrack
    trackRef={trackRefCb.current}
    class={cls('bake-ui-slider', props.disabled ? 'bake-ui-disabled' : '', props.class, props.className)}
    style={props.style}
    role="slider"
    aria-label={props.accessibilityLabel}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={value}
    aria-disabled={props.disabled ? 'true' : 'false'}
    tabindex={props.disabled ? '-1' : '0'}
    data-testid={props.testID}
    onKeyDown={(e) => {
      if (props.disabled) return;
      const next = sliderKeyValue(e.key, value, min, max, props.step);
      if (next === undefined) return;
      e.preventDefault();
      if (next !== value) props.onValueChange?.(next);
    }}
    onPointerDown={(e) => {
      if (props.disabled) return;
      e.currentTarget?.setPointerCapture?.(e.pointerId);
      at(e, true);
    }}
    onPointerMove={(e) => {
      if (!props.disabled && e.buttons) at(e, false);
    }}
  >
    <Box class="bake-ui-slider-track"></Box>
    <Box class="bake-ui-slider-fill" style={{ width: frac * 100 + '%' }}></Box>
    <Box class="bake-ui-slider-thumb" style={{ left: frac * 100 + '%' }}></Box>
  </SliderTrack>
}

const cls = (...names) => names.filter(Boolean).join(' ');
