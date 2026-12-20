import { Modal, Pressable, View, type ViewProps } from '@bake-native/react';
import { useState, type ReactNode } from 'react';

type PopupProps = {
  open: boolean;
  anchor?: { current: { x: number; y: number; width: number; height: number } | null };
  onClose?: () => void;
  manual?: boolean;
  /** A change shows an open popup again: it goes to the top of the top layer. */
  raise?: unknown;
  className?: string;
  role?: ViewProps['accessibilityRole'];
  modal?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-live'?: 'off' | 'polite' | 'assertive';
  children?: ReactNode;
};

export function Popup(props: PopupProps) {
  const [height, setHeight] = useState(0);
  const rect = props.open && props.anchor?.current;
  const above = rect && height > 0 && rect.y + rect.height + 160 > height && rect.y > height / 2;
  const menuPosition = rect
    ? {
        left: Math.max(4, rect.x + rect.width - 200),
        top: above ? undefined : rect.y + rect.height + 4,
        bottom: above ? height - rect.y + 4 : undefined,
      }
    : undefined;
  if (!props.open) return null;
  if (props.manual)
    return (
      <View
        className={props.className}
        accessibilityRole={props.role}
        aria-live={props['aria-live']}
        accessibilityLabel={props['aria-label']}
        aria-labelledby={props['aria-labelledby']}
        aria-describedby={props['aria-describedby']}
      >
        {props.children}
      </View>
    );
  return (
    <Modal
      visible={props.open}
      transparent
      onRequestClose={props.onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose?.();
      }}
    >
      <View
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={{ flex: 1, position: 'relative', justifyContent: 'center' }}
      >
        <Pressable className="scrim" accessibilityLabel="Dismiss" onPress={props.onClose} />
        <View
          style={menuPosition}
          className={props.className}
          accessibilityRole={props.role}
          accessibilityLabel={props['aria-label']}
          aria-labelledby={props['aria-labelledby']}
          aria-describedby={props['aria-describedby']}
        >
          {props.children}
        </View>
      </View>
    </Modal>
  );
}
