import { hostAttributes, textAttributes } from './host-attributes.js';
import { useRef } from 'octane';
import { imageFit, imageSource, safeAreaStyle, viewRefCallback, writtenStyle } from '@bake-native/core/host';
import { keepMark, mapRole, octaneStyle } from './style.js';
import { useWebLayout } from './hooks.tsrx';

function webImageStyle(props) {
  const base = octaneStyle(props.style);
  if (props.resizeMode == null) return base;
  return {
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
    {...hostAttributes(props)}
  >{props.children}</div>
}

export function ForwardedViewWeb(p) @{
  <BakeNativeContainerWeb {...p.input} style={p.style}>{p.children}</BakeNativeContainerWeb>
}

export function BakeNativeSafeAreaViewWeb(props) @{
  const style = safeAreaStyle(octaneStyle(props.style), props.edges);
  <BakeNativeContainerWeb {...props} style={style}>{props.children}</BakeNativeContainerWeb>
}

export function BakeNativeTextWeb(props) @{
  const cls = props.class ?? props.className;
  const ref = props.ref == null ? undefined : viewRefCallback(props.ref);
  const host = textAttributes(props);
  if (host.role == null && /^[1-6]$/.test(host['aria-level'])) host.role = 'heading';
  <span
    ref={ref}
    class={cls}
    style={webTextStyle(props)}
    {...host}
  >{props.children}</span>
}

export function BakeNativeImageWeb(props) @{
  const cls = props.class ?? props.className;
  <img
    data-bn-image=""
    class={cls}
    style={webImageStyle(props) /* bake-allow aot-static-style -- checked at the call site */}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props['aria-label'] ?? props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole ?? props.role)}
    src={imageSource(props.source)}
    alt={props.alt ?? props.accessibilityLabel ?? ''}
    onLoad={props.onLoad}
    onError={props.onError}
  />
}
