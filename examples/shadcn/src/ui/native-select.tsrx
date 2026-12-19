import { Picker } from '@bake-native/octane/ui';

export function NativeSelect(props) @{
  <Picker accessibilityLabel={props['aria-label']} selectedValue={props.value} onValueChange={props.onValueChange}>
    {props.children}
  </Picker>
}
