# UI SDK dashboard

Relay, a release dashboard whose behaviors are [UI SDK](https://github.com/vercel-labs/ui)
primitives (`@ui-sdk/core` 0.1.0-beta.18) rendered by a small Octane adapter. It builds for the
web, iOS, macOS, Android and Windows with the published UI SDK package.

- `src/primitives.ts`: the behaviors, written with `definePrimitive`. `choice` drives the range
  picker, the views, the deploy strategy and the log level, `onOff` the error overlay and the
  alerts, `checklist` the release checklist, `gauge` the budget meter, `overlay` the modal layer
  (deploy dialog, rollback alert, service sheet, command palette), `menu` a deploy row's actions,
  `toaster` the toasts, `disclosureGroup` the incidents accordion, `range` the canary slider,
  `pager` and `busy` the log table. `src/search-field.ts` is the README's search field (the
  service filter and the palette's query).
- `src/anchor.tsrx`: `<Popup>`, a popover in the top layer (the Popover API) shown while its
  primitive says so, and the anchor name a menu's trigger gets (CSS anchor positioning puts the
  menu under it).
- `src/sdk.ts`: the adapter. Each slot's attributes become props and its `press` becomes
  `onClick`. No element goes to the core.
- `src/styles.css`: plain CSS with `@media` breakpoints. Below 40rem it is one column with the
  KPIs two by two. From 40rem (a foldable's inner screen upright) it is two columns, and from
  52rem (a foldable on its side, a tablet or a desktop) three.

Interactions: range (24h / 7 days / 30 days), tap a bar to read it, the Errors overlay, the
service filter with its empty state, a service row opens its sheet (Restart), Deploy opens a
dialog (strategy radios, canary slider) and the deploy goes queued → building → live, a deploy
row's ⋯ menu (View service, Copy id, Roll back… behind an alert dialog), ⌘K or Search opens the
command palette, the incidents accordion, the log table's level filter, pages and loading
skeleton, toasts for each action, the alert switches, and the checklist that unlocks Ship.

Overlays are popovers in the top layer, rendered next to what opens them: they paint above the page
without a portal or an overlay layer at the root. A modal's scrim is its `::backdrop`; a press
outside an overlay or Escape closes it (light dismiss) on every target. A deploy row's menu is
anchored to its ⋯ button with CSS anchor positioning and flips above it near the bottom of the
screen. There is no focus trap or focus return: native targets have no focus API.

## Why not `@ui-sdk/core/switch`, `/tabs`, …

The ready-made components (`switch`, `checkbox`, `toggle`, `tabs`, `segmented-control`,
`meter`, `progress`) work without elements in Node: state, ARIA attributes, presses and keyed
items all run. `bake build --target ios` still rejects every one of them. Their modules reference
DOM globals (`document`, `window`, `navigator`, `HTMLButtonElement` and other element classes,
`MouseEvent`, `MutationObserver`, `getComputedStyle`, `CSS`) inside functions, on paths that
only run with a bound element or after a `typeof document === "undefined"` early return (for
example `foundation/kernel/modality.js`, `foundation/text/locale.js`). bake's check rejects the
references themselves. `meter` and `progress` fail on `document` and `navigator` alone.
`definePrimitive` builds, so the dashboard defines the same behaviors with it.
