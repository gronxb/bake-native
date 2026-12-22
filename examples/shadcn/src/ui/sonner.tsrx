import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';
export function Toaster(props) @{
  @if (props.toasts.length) {
    <View
      accessibilityRole="status"
      aria-live="polite"
      style={{ pointerEvents: 'none' }}
      class={cn('absolute z-50 top-auto right-4 bottom-[calc(env(safe-area-inset-bottom)+1rem)] left-4 m-0 flex-col gap-2 overflow-visible border-0 bg-transparent p-0 sm:right-6 sm:left-auto sm:w-80')}
    >
      @for (const t of props.toasts; key t.id) {
        <Toast toast={t} onDismiss={props.onDismiss} />
      }
    </View>
  }
}

function Toast(props) @{
  const t = props.toast;
  const bad = t.tone === 'destructive';
  <View class="bake-slide-up flex flex-row items-center gap-3 rounded-lg border border-foreground/10 bg-popover px-4 py-3 text-sm text-popover-foreground">
    <svg class={cn('size-4 shrink-0', bad ? 'text-destructive' : 'text-foreground')} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d={bad ? 'M12 8v4M12 16h.01' : 'm9 12 2 2 4-4'} />
    </svg>
    <View class="flex min-w-0 flex-1 flex-col gap-0.5">
      <View class="font-medium">{t.title}</View>
      <View class={t.description ? 'text-xs text-muted-foreground' : 'hidden'}>{t.description ?? ''}</View>
    </View>
    <Pressable
      style={{ pointerEvents: 'auto' }}
      class={t.action ? 'h-7 shrink-0 items-center justify-center rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground' : 'hidden'}
      onPress={() => { t.action?.onClick(); props.onDismiss(t.id); }}
    >
      {t.action?.label ?? ''}
    </Pressable>
  </View>
}
