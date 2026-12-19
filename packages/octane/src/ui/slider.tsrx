// @bake-native/octane/ui's Slider. Web and Windows: a CSS track and thumb driven by pointer events
// (slider-css.tsrx), so both draw the same pixels (the platform range control has a different
// size on each). iOS, macOS and Android (no raw pointer input to the core yet): the platform's
// Slider primitive. The choice is made at module level on BAKE_TARGET, so each bundle has one.
import { CssSlider } from './slider-css.tsrx';

const CSS = import.meta.env.BAKE_TARGET === 'web' || import.meta.env.BAKE_TARGET === 'windows';

function RangeSlider(props) @{
  <bake-slider
    class="bake-ui-range"
    aria-label={props.accessibilityLabel}
    min={String(props.min ?? 0)}
    max={String(props.max ?? 1)}
    step={props.step == null ? 'any' : String(props.step)}
    value={String(props.value ?? props.min ?? 0)}
    disabled={props.disabled ?? false}
    data-testid={props.testID}
    onInput={(e) => props.onValueChange?.(Number(e.target.value))}
  />
}

export const Slider = CSS ? CssSlider : RangeSlider;
