import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Breadcrumb (radix base). Links are buttons (no href on native targets); the
// last item is the current page (aria-current="page"). Classes verbatim except
// `wrap-break-word` (overflow-wrap other than normal is not drawn on Android).
export function Breadcrumb(props) @{
  <View accessibilityRole="navigation" accessibilityLabel="breadcrumb" class={props.class}>
    <View accessibilityRole="list" class="flex flex-row flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
      @for (const item of props.items.map((label, i) => ({ label, i, last: i === props.items.length - 1 })); key item.i) {
        <BreadcrumbItem item={item} onNavigate={props.onNavigate} />
      }
    </View>
  </View>
}

// One item: the separator before it (hidden on the first), then the link, or the current page
// (the last item: aria-current="page", not pressable).
function BreadcrumbItem(props) @{
  const item = props.item;
  <View accessibilityRole="listitem" class="flex flex-row items-center gap-1.5">
    <svg aria-hidden="true" class={item.i === 0 ? 'hidden' : 'size-3.5'} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m9 18 6-6-6-6" />
    </svg>
    <Pressable
      aria-current={item.last ? 'page' : undefined}
      disabled={item.last}
      class={item.last ? 'items-center justify-center border border-transparent font-normal text-foreground' : 'items-center justify-center border border-transparent transition-colors hover:text-foreground'}
      onPress={() => props.onNavigate?.(item.i)}
    >
      {item.label}
    </Pressable>
  </View>
}
