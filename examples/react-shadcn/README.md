# shadcn/ui gallery in BakeNative React

This example is a gallery of shadcn/ui 4.23.1 components (Nova preset) on web,
iOS and Android. The first screen keeps a notification settings card (Card,
Button and Dialog) and lists 51 components; each opens a page with its demo
(`src/demos/<name>.tsx`, listed in `src/gallery.tsx`).

The app owns the component source in `src/components/ui/`: the files the shadcn
CLI wrote (`shadcn add --all`), with relative imports and the individual Radix
packages they need. Where a published package does not build for native targets
(it reads `window` or `document`, uses DOM observers, renders `<style>`, or
passes inline styles through a spread), the file keeps its exports and class strings and runs on an app-owned stand-in instead:

- `src/components/ui/primitives/`: the parts of Radix's and other packages' APIs
  that the shadcn files use, on web standards every target has. Popover,
  Tooltip, HoverCard, DropdownMenu, ContextMenu, Menubar, Select,
  NavigationMenu, Accordion, Collapsible, Slider, ScrollArea, Drawer, Resizable, Input OTP, Command, Carousel, Calendar and Sonner run as published:
  `@bake-native/react` stands in for Radix's Popper (and the Tooltip, HoverCard,
  menu, Select, NavigationMenu, Accordion, Collapsible, Slider, ScrollArea, `vaul`, `react-resizable-panels`, `input-otp`, `cmdk`, `embla-carousel-react`, `react-day-picker`, `sonner` and `next-themes` packages) on
  native targets. Select takes
  `position="popper"` there (the demo's); the default item-aligned list throws.
- The components whose Radix package does not build are rewritten in place with
  the CLI's class strings and exports; each starts with a comment that says why.

| Component | How it runs on native targets |
| --- | --- |
| Accordion, Alert, Alert Dialog, Aspect Ratio, Avatar, Badge, Breadcrumb, Button, Button Group, Calendar, Card, Carousel, Checkbox, Collapsible, Command, Context Menu, Dialog, Drawer, Dropdown Menu, Empty, Field, Hover Card, Input, Input Group, Input OTP, Item, Kbd, Label, Menubar, Native Select, Navigation Menu, Pagination, Popover, Progress, Radio Group, Resizable, Scroll Area, Select, Separator, Sheet, Skeleton, Slider, Sonner, Spinner, Switch, Table, Tabs, Textarea, Toggle, Toggle Group, Tooltip | The CLI's file, unchanged |
| Chart | recharts on the web only (it reads `Intl`, `window` and `document`); native targets draw the same data with boxes |

The form demo uses Field: the CLI writes no `form.tsx` for this style. Not in
the gallery: Sidebar (it reads `matchMedia` and cookies), Combobox (Base UI),
and the chat components of shadcn 4 (Message, Bubble, Attachment, …).

## Build

From the repository root:

```sh
pnpm --filter @bake-native/example-react-shadcn build   # web, ios and android (bake.config.ts)
```

On the native targets `bake build` lowers the Tailwind v4 stylesheet to what the
native engine reads, checks every element the components create, and bakes the
first screen into `app.baked`. `css.webOnly` in `bake.config.ts` lists the
generated CSS the native targets leave out, with what each entry changes, and
the build prints what each target dropped. `src/index.css` keeps Tailwind from
generating a few utilities that words in the sources would otherwise produce.
The design is in
[docs/design/react-shadcn-native.md](../../docs/design/react-shadcn-native.md).

Differences from a `shadcn init` project, all in the app's own files:

- `src/index.css` does not import a web font package. `fonts: ['geist']` in
  `bake.config.ts` bundles Geist for every target, and the theme names that family.
- The demos show their state in a `<p role="status">`, and the calendar's dates
  are UTC midnights, so a first render reads no clock.

## Tests

```sh
# On every platform: tests/e2e/scenarios/react-shadcn (all five) and tests/e2e/platform/react-shadcn
node tests/e2e/prepare.ts web --only examples/react-shadcn
pnpm e2e:web scenarios/react-shadcn platform/react-shadcn
pnpm e2e:windows scenarios/react-shadcn platform/react-shadcn   # after prepare.ts windows
pnpm e2e:macos scenarios/react-shadcn platform/react-shadcn     # after prepare.ts macos
# The shadcn/ui row of the Brownfield app's React tab (iOS simulator, Android device)
E2E_IOS_DEVICE=<udid> pnpm e2e:ios scenarios/react-shadcn platform/react-shadcn
E2E_ANDROID_SERIAL=<serial> pnpm e2e:android scenarios/react-shadcn platform/react-shadcn
```

The web tests open the confirmation dialog, check its rendered placement, and
verify that Escape and confirmation both return focus to the trigger; then they
open each component's page and use its demo (menus, dialogs, the calendar, the
command filter, the toaster and the rest). The native tests check that the
first screen is in the first frame before Hermes starts, that adopting it
creates no view, and that the dialog opens as a modal dialog and closes on a
press on its dimmer, on the platform's close request (the accessibility escape
on iOS, Escape and Back on Android) and on confirmation.
