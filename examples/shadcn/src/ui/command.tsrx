import { cn } from '@octanejs/shadcn/cn';
import { Pressable, Text, TextInput, View } from '@bake-native/octane';
// A command palette in the style of shadcn's Command (cmdk inside a Dialog). @octanejs/shadcn has
// no command family (cmdk measures and scrolls DOM nodes), so the list is app-owned: the screen
// passes the groups and the query, the palette filters by label and keywords, Arrow keys move the
// active option (keydown from the focused field), Enter submits the field and runs it, a tap runs
// one. As cmdk: the field is a combobox whose aria-activedescendant is the active option of the
// listbox it controls (screen readers follow the active option while the focus stays in the field).
// Rendered inside <Dialog> (dialog.tsrx), which moves the focus to the field when it opens.
export function Command(props) @{
  const q = props.query.trim().toLowerCase();
  const groups = props.groups
    .map((g) => ({ ...g, items: g.items.filter((it) => !q || (it.label + ' ' + (it.keywords ?? '')).toLowerCase().includes(q)) }))
    .filter((g) => g.items.length > 0);
  const flat = groups.flatMap((g) => g.items);
  const active = Math.min(props.active, flat.length - 1);
  const activeId = flat[active]?.id;
  <View class="flex w-full flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground">
    <View class="flex flex-row h-11 items-center gap-2 border-b px-3">
      <svg class="size-4 shrink-0 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
      <TextInput
        accessibilityRole="combobox"
        accessibilityState={{ expanded: true }}
        aria-controls="command-list"
        aria-activedescendant={activeId ? 'command-item-' + activeId : undefined}
        accessibilityLabel="Search commands"
        placeholder="Type a command or search…"
        value={props.query}
        class="h-10 w-full min-w-0 border-0 bg-transparent text-sm outline-none"
        onChangeText={props.onQueryChange}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); props.onActiveChange(Math.min(active + 1, flat.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); props.onActiveChange(Math.max(active - 1, 0)); }
        }}
        onSubmitEditing={() => { if (flat[active]) props.onRun(flat[active]); }}
      />
    </View>
    <View accessibilityRole="listbox" nativeID="command-list" accessibilityLabel="Commands" class="flex max-h-72 flex-col overflow-y-auto p-1">
      @if (flat.length === 0) {
        <View class="py-6 text-center text-sm text-muted-foreground">No results found.</View>
      }
      @for (const g of groups; key g.heading) {
        <CommandGroup group={g} activeId={activeId} onRun={props.onRun} />
      }
    </View>
  </View>
}

function CommandGroup(props) @{
  <View accessibilityRole="group" accessibilityLabel={props.group.heading} class="flex flex-col">
    <View class="px-2 py-1.5 text-xs font-medium text-muted-foreground">{props.group.heading}</View>
    @for (const it of props.group.items; key it.id) {
      <Pressable
        accessibilityRole="option"
        nativeID={'command-item-' + it.id}
        accessibilityState={{ selected: it.id === props.activeId }}
        class={cn('flex flex-row items-center gap-2 rounded-md px-2 py-1.5 text-sm', it.id === props.activeId ? 'bg-accent text-accent-foreground' : '')}
        onPress={() => props.onRun(it)}
      >
        <Text class="flex-1">{it.label}</Text>
        <Text class="text-xs tracking-widest text-muted-foreground">{it.shortcut ?? ''}</Text>
      </Pressable>
    }
  </View>
}
