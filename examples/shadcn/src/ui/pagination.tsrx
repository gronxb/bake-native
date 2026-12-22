import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';
import { buttonVariants } from './button.tsrx';

export function Pagination(props) @{
  <View accessibilityRole="navigation" accessibilityLabel="pagination" class={cn('mx-auto flex flex-row w-full justify-center', props.class)}>
    <View class="flex flex-row items-center gap-0.5">
      <Pressable accessibilityLabel="Go to previous page" disabled={props.page <= 1} class={buttonVariants({ variant: 'ghost', size: 'default' })} onPress={() => props.onPageChange(props.page - 1)}>
        Previous
      </Pressable>
      @for (const n of Array.from({ length: props.pages }, (_, i) => i + 1); key n) {
        <Pressable
          aria-current={n === props.page ? 'page' : undefined}
          class={buttonVariants({ variant: n === props.page ? 'outline' : 'ghost', size: 'icon' })}
          onPress={() => props.onPageChange(n)}
        >
          {String(n)}
        </Pressable>
      }
      <Pressable accessibilityLabel="Go to next page" disabled={props.page >= props.pages} class={buttonVariants({ variant: 'ghost', size: 'default' })} onPress={() => props.onPageChange(props.page + 1)}>
        Next
      </Pressable>
    </View>
  </View>
}
