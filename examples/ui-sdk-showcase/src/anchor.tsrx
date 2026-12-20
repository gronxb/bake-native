import { useState } from 'octane';
import { Modal, Pressable, View } from '@bake-native/octane';

export function Popup(props) @{
  const [height, setHeight] = useState(0);
  const rect = props.open && props.anchor?.current;
  const above = rect && height > 0 && rect.y + rect.height + 160 > height && rect.y > height / 2;
  const menuPosition = rect ? {
    left: Math.max(4, rect.x + rect.width - 200),
    top: above ? undefined : rect.y + rect.height + 4,
    bottom: above ? height - rect.y + 4 : undefined,
  } : undefined;
  @if (props.open && props.manual) {
    <View class={props.class} accessibilityRole={props.role} aria-live={props['aria-live']} accessibilityLabel={props['aria-label']} aria-labelledby={props['aria-labelledby']} aria-describedby={props['aria-describedby']}>
        {props.children}
      </View>
  } @else if (props.open) {
    <Modal visible={props.open} transparent onRequestClose={props.onClose} onKeyDown={(e) => { if (e.key === 'Escape') props.onClose?.(); }}>
      <View onLayout={(e) => setHeight(e.nativeEvent.layout.height)} style={{ flex: 1, position: 'relative', justifyContent: 'center' }}>
        <Pressable class="scrim" accessibilityLabel="Dismiss" onPress={props.onClose} />
        <View style={menuPosition} class={props.class} accessibilityRole={props.role} accessibilityLabel={props['aria-label']} aria-labelledby={props['aria-labelledby']} aria-describedby={props['aria-describedby']}>
          {props.children}
        </View>
      </View>
    </Modal>
  }
}
