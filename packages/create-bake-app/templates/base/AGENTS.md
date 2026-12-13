# Agent notes

This app uses __RENDERER_NAME__ (`__STARTER__` template). The UI lives in `__APP_ENTRY__` and `src/styles.css`.

__DESIGN_GUIDANCE__
- For app work, follow [bakenative-app](.agents/skills/bakenative-app/SKILL.md).
  For platform APIs or native views, follow [bakenative-native](.agents/skills/bakenative-native/SKILL.md)
  to check installed APIs and the registry before creating a custom implementation.
- The app targets __TARGET_LIST__ (`targets` in `bake.config.ts`). Use
  `pnpm exec bake check --target <target>` to check without writing a bundle. Use the target's
  build command in the README. Native builds reject unsupported elements, attributes, globals,
  and CSS with the reason and a supported alternative.
- Keep code that only one target can run behind `import.meta.env.BAKE_TARGET` (`'web'`, `'ios'`,
  `'mac'`, `'android'`, `'windows'`), decided at module level so the other targets' bundles do
  not contain it.
- Render the first screen from deterministic props and state. Read time and live data in events
  or effects. Use stable keys for lists.
- Do not call native functions during render: the build-time snapshot bake has no native
  modules.
- Native modules live in `native/<name>/`: a spec (`<Name>.native.ts`) and one implementation
  per target (`.swift`, `.kt`, `.rs`, `.web.ts`). Get one from the registry with
  `pnpm exec bake add <name>` (recorded in `bake-modules.json`; `bake module diff` / `bake module upgrade` merge
  registry updates). Use `pnpm exec bake module new <Name>` or `pnpm exec bake view new <Name>`.
  Start with the TypeScript spec, update each implementation, regenerate view bindings with
  `pnpm exec bake view gen <spec>`, then run `pnpm exec bake check`. Rebuild the native app
  to register linked implementations. Register hand-written host definitions before loading
  the bundle and wrap module calls with typed `invoke` functions. Never edit generated `.bake/` files.
- `__RENDERER_PACKAGE__` supplies the renderer. The app supplies its `__RENDERER__` runtime and Vite.
__HOSTS_BULLET__
