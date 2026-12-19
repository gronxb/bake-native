import { useRef } from 'octane';
import { imageFit, imageSource, viewRefCallback, writtenStyle } from '@bake-native/core/host';
import { keepMark, mapAriaFlag, mapAriaHidden, mapRole, octaneStyle, wrapPressHandler } from './style.js';
import { useWebLayout } from './hooks.tsrx';

function webImageStyle(props) {
  const base = octaneStyle(props.style);
  return {
    display: 'block',
    objectFit: imageFit(props.resizeMode),
    ...(typeof base === 'object' ? base : {}),
  };
}

function webTextStyle(props) {
  const base = octaneStyle(props.style);
  if (typeof props.numberOfLines === 'number' && props.numberOfLines > 0) {
    return {
      ...(typeof base === 'object' ? base : {}),
      overflow: 'hidden',
      display: '-webkit-box',
      WebkitLineClamp: props.numberOfLines,
      WebkitBoxOrient: 'vertical',
    };
  }
  return base;
}

export function BakeNativeContainerWeb(props) @{
  const elRef = useRef(null);
  useWebLayout(elRef, props.onLayout);
  const viewCb = props.ref == null ? undefined : viewRefCallback(props.ref);
  const combinedRef =
    props.onLayout == null
      ? viewCb
      : (node) => {
          elRef.current = node;
          return viewCb?.(node);
        };
  const normalized = octaneStyle(props.style);
  const style = viewCb === undefined ? normalized : keepMark(writtenStyle(normalized), props.style);
  const cls = props.class ?? props.className;
  <div
    data-bn-view=""
    ref={combinedRef}
    class={cls}
    style={style}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole)}
    aria-hidden={mapAriaHidden(props['aria-hidden'])}
    aria-busy={mapAriaFlag(props.accessibilityState, 'busy')}
    aria-checked={mapAriaFlag(props.accessibilityState, 'checked')}
    aria-disabled={mapAriaFlag(props.accessibilityState, 'disabled')}
    aria-expanded={mapAriaFlag(props.accessibilityState, 'expanded')}
    aria-selected={mapAriaFlag(props.accessibilityState, 'selected')}
    aria-current={props['aria-current']}
    onKeyDown={props.onKeyDown}
  >{props.children}</div>
}

export function BakeNativeTextWeb(props) @{
  const cls = props.class ?? props.className;
  <span
    class={cls}
    style={webTextStyle(props)}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole)}
    aria-busy={mapAriaFlag(props.accessibilityState, 'busy')}
    aria-checked={mapAriaFlag(props.accessibilityState, 'checked')}
    aria-disabled={mapAriaFlag(props.accessibilityState, 'disabled')}
    aria-expanded={mapAriaFlag(props.accessibilityState, 'expanded')}
    aria-selected={mapAriaFlag(props.accessibilityState, 'selected')}
    onClick={props.onPress === undefined ? undefined : wrapPressHandler(props.onPress, false)}
  >{props.children}</span>
}

export function BakeNativeImageWeb(props) @{
  const cls = props.class ?? props.className;
  <img
    class={cls}
    style={webImageStyle(props) /* bake-allow aot-static-style -- checked at the call site */}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole)}
    src={imageSource(props.source)}
    alt={props.alt ?? props.accessibilityLabel ?? ''}
    onLoad={props.onLoad}
    onError={props.onError}
  />
}
