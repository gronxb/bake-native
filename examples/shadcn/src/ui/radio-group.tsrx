import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function RadioGroup(props) @{
  <View accessibilityRole="radiogroup" accessibilityLabel={props['aria-label']} class={cn('flex flex-col w-full gap-3', props.class)}>
    {props.children}
  </View>
}

export function RadioGroupItem(props) @{
  <Pressable
    accessibilityRole="radio"
    accessibilityState={{ checked: props.checked }}
    accessibilityLabel={props['aria-label']}
    class={cn('flex flex-row aspect-square size-4 shrink-0 items-center justify-center rounded-full border border-input text-primary outline-none focus-visible:border-ring dark:bg-input/30', props.checked ? 'border-primary' : '', props.class)}
    onPress={props.onSelect}
  >
    @if (props.checked) {
      <View class="size-2 rounded-full bg-primary" />
    }
  </Pressable>
}
