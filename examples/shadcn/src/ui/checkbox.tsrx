import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Checkbox(props) @{
  <Pressable
    accessibilityRole="checkbox"
    accessibilityState={{ checked: props.checked, disabled: props.disabled }}
    accessibilityLabel={props['aria-label']}
    class={cn(
      'peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors outline-none group-has-disabled/field:opacity-50 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary',
      props.checked ? 'bg-primary border-primary text-primary-foreground' : '',
      props.class,
    )}
    onPress={() => props.onCheckedChange?.(!props.checked)}
  >
    @if (props.checked) {
      <View class="flex flex-row items-center justify-center text-current transition-none [&>[viewBox]]:size-3.5">
        <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </View>
    }
  </Pressable>
}
