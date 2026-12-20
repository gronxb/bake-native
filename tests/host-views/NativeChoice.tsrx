import { CUSTOM_TYPE } from '@bake-native/core/host';

export function NativeChoice(props) @{
  <bake-custom customTypeId={props.role === 'radio' ? CUSTOM_TYPE.Radio : CUSTOM_TYPE.Checkbox}
    role={props.role} aria-label={props.label} data-testid={props.testID}
    checked={props.checked} onClick={(event) => {
      if (props.onActivate(event.target.checked) === false) event.preventDefault();
    }}
    onChange={props.onValueChange ? (event) => props.onValueChange(event.target.checked) : undefined}
  />
}
